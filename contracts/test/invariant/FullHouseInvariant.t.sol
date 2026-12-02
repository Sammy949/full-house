// SPDX-License-Identifier: MIT
pragma solidity ^0.8.26;

import {Test} from "forge-std/Test.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {FullHouse} from "../../src/FullHouse.sol";
import {BlacklistUSD8} from "../mocks/BlacklistUSD8.sol";
import {Signing} from "../Signing.sol";

/// The calls the handler needs, implemented by both BlacklistUSD8 (mock) and real tUSD8 (FiatToken v2.2).
interface IInvariantToken is IERC20 {
    function DOMAIN_SEPARATOR() external view returns (bytes32);
    function isBlacklisted(address account) external view returns (bool);
}

/// Real tUSD8's blacklist controls (fork mode only).
interface IFiatBlacklist {
    function blacklister() external view returns (address);
    function blacklist(address account) external;
    function unBlacklist(address account) external;
}

/// @dev Drives FullHouse with random sequences of every user-facing operation, signing like real wallets,
///      and records what the invariants need. Calls that revert are fine (the fuzzer tries many invalid
///      things); the invariants only care about state after successful ones.
contract Handler is Test {
    FullHouse public fh;
    IInvariantToken public token;
    /// true: real tUSD8 on a fork (fund with `deal`, blacklist through its blacklister). false: BlacklistUSD8.
    bool public immutable realToken;

    uint256 public constant N = 4;
    uint256 public constant START = 1_000e6;
    address[N] public actors;
    uint256[N] internal keys;

    uint256[2] public venueIds;
    address[2] public payouts;

    // ghosts
    mapping(address => uint256) public iouPaid;
    mapping(address => uint256) public iouReceived;
    mapping(uint256 => FullHouse.Status) public lastStatus;
    bool public terminalStatusChanged;
    bool public seatPaidAtOrAfterDeadline;
    bool public confirmedWhileNotFull;
    mapping(bytes32 => uint256) public calls;

    constructor(FullHouse fh_, address token_, bool realToken_) {
        fh = fh_;
        token = IInvariantToken(token_);
        realToken = realToken_;
        for (uint256 i; i < N; ++i) {
            (actors[i], keys[i]) = makeAddrAndKey(string.concat("actor", vm.toString(i)));
            if (realToken) deal(address(token), actors[i], START);
            else BlacklistUSD8(address(token)).mint(actors[i], START);
        }
        payouts[0] = makeAddr("payoutA");
        payouts[1] = makeAddr("payoutB");
        venueIds[0] = fh.registerVenue(payouts[0], 10 minutes, true, "Backstop OK");
        venueIds[1] = fh.registerVenue(payouts[1], 20 minutes, false, "No Backstop");
    }

    function actorCount() external pure returns (uint256) {
        return N;
    }

    // ------------------------------------------------------------------ helpers

    function _auth(uint256 i, uint256 value, bytes32 nonce) internal view returns (FullHouse.Auth memory out) {
        Signing.Auth memory m;
        m.from = actors[i];
        m.to = address(fh);
        m.value = value;
        m.validBefore = block.timestamp + 1 hours;
        m.nonce = nonce;
        out.from = actors[i];
        out.validBefore = m.validBefore;
        (out.v, out.r, out.s) = Signing.signReceive(vm, keys[i], token.DOMAIN_SEPARATOR(), m);
    }

    function _signAction(uint256 i, FullHouse.Action memory act) internal view returns (bytes memory) {
        (uint8 v, bytes32 r, bytes32 s) = vm.sign(keys[i], fh.actionDigest(act));
        return abi.encodePacked(r, s, v);
    }

    function _action(FullHouse.ActionKind kind, uint256 id, uint256 i, address debtor, uint8 seats)
        internal
        view
        returns (FullHouse.Action memory)
    {
        return FullHouse.Action(
            kind, id, fh.getBooking(id).bookingHash, actors[i], debtor, seats, fh.nonces(actors[i]), block.timestamp + 1 hours
        );
    }

    function _booking(uint256 seed) internal view returns (uint256) {
        uint256 n = fh.bookingCount();
        return n == 0 ? 0 : _bound(seed, 1, n);
    }

    /// An Open booking, scanning from a random start, or 0 if none. Steering towards valid targets keeps the
    /// fuzzer's calls succeeding; invalid calls are covered by the unit tests' revert checks.
    function _openBooking(uint256 seed) internal view returns (uint256) {
        uint256 n = fh.bookingCount();
        if (n == 0) return 0;
        uint256 start = _bound(seed, 1, n);
        for (uint256 k; k < n; ++k) {
            uint256 id = (start - 1 + k) % n + 1;
            if (fh.getBooking(id).status == FullHouse.Status.Open) return id;
        }
        return 0;
    }

    /// Mostly an Open booking, but one call in three targets ANY booking (including Confirmed, Expired and
    /// Cancelled ones), so rules like "a confirmed booking can't be expired" are actually exercised.
    function _target(uint256 seed) internal view returns (uint256) {
        return seed % 3 == 0 ? _booking(seed) : _openBooking(seed);
    }

    /// First actor from a random start that satisfies `want(id, actor)`; N if none.
    function _pickActor(uint256 seed, uint256 id, function(uint256, address) internal view returns (bool) want)
        internal
        view
        returns (uint256)
    {
        uint256 start = _bound(seed, 0, N - 1);
        for (uint256 k; k < N; ++k) {
            uint256 i = (start + k) % N;
            if (want(id, actors[i])) return i;
        }
        return N;
    }

    function _canPay(uint256 id, address a) internal view returns (bool) {
        return fh.seatsHeld(id, a) == 0 && !token.isBlacklisted(a);
    }

    function _holdsCancellableSeat(uint256 id, address a) internal view returns (bool) {
        return fh.seatsHeld(id, a) > 0 && fh.getBooking(id).organiser != a;
    }

    function _indexOf(address a) internal view returns (uint256) {
        for (uint256 i; i < N; ++i) if (actors[i] == a) return i;
        return type(uint256).max;
    }

    /// Run after every call: final states must never change, confirmed bookings must be full.
    function _afterCall() internal {
        uint256 n = fh.bookingCount();
        for (uint256 id = 1; id <= n; ++id) {
            FullHouse.Booking memory b = fh.getBooking(id);
            FullHouse.Status prev = lastStatus[id];
            if (prev != FullHouse.Status.None && prev != FullHouse.Status.Open && prev != b.status) {
                terminalStatusChanged = true;
            }
            if (b.status == FullHouse.Status.Confirmed && b.paidSeats != b.seats) confirmedWhileNotFull = true;
            lastStatus[id] = b.status;
        }
    }

    // ------------------------------------------------------------------ actions

    function create(uint256 orgSeed, uint256 venueSeed, uint256 seatsSeed, uint256 priceSeed, uint256 salt) external {
        uint256 o = _bound(orgSeed, 0, N - 1);
        uint256 venueId = venueIds[_bound(venueSeed, 0, 1)];
        uint8 seats = uint8(_bound(seatsSeed, 2, 6));
        uint96 price = uint96(_bound(priceSeed, 1, 20e6));
        bytes32 nonce = fh.createNonce(actors[o], venueId, price, seats, "ref", bytes32(salt));
        FullHouse.Auth memory a = _auth(o, price, nonce);
        try fh.createBooking(venueId, price, seats, "ref", bytes32(salt), a) {
            calls["create"]++;
        } catch {}
        _afterCall();
    }

    function pay(uint256 bookingSeed, uint256 actorSeed) external {
        uint256 id = _target(bookingSeed);
        if (id == 0) return;
        uint256 i = _pickActor(actorSeed, id, _canPay);
        if (i == N) return;
        FullHouse.Booking memory b = fh.getBooking(id);
        FullHouse.Auth memory a = _auth(i, b.seatPrice, fh.seatNonce(id, actors[i]));
        try fh.paySeat(id, a) {
            calls["pay"]++;
            if (block.timestamp >= b.deadline) seatPaidAtOrAfterDeadline = true;
        } catch {}
        _afterCall();
    }

    function cancelSeat(uint256 bookingSeed, uint256 actorSeed, bool signed) external {
        uint256 id = _target(bookingSeed);
        if (id == 0) return;
        uint256 i = _pickActor(actorSeed, id, _holdsCancellableSeat);
        if (i == N) return;
        if (signed) {
            FullHouse.Action memory act = _action(FullHouse.ActionKind.CancelSeat, id, i, address(0), 0);
            bytes memory sig = _signAction(i, act);
            try fh.executeAction(act, sig) {
                calls["cancelSeat.signed"]++;
            } catch {}
        } else {
            vm.prank(actors[i]);
            try fh.cancelSeat(id) {
                calls["cancelSeat"]++;
            } catch {}
        }
        _afterCall();
    }

    function cancelBooking(uint256 bookingSeed, uint256 actorSeed, bool signed) external {
        uint256 id = _target(bookingSeed);
        if (id == 0) return;
        // 3 in 4: the organiser. Otherwise a random actor, which must fail unless it is the organiser.
        uint256 i = actorSeed % 4 == 0 ? _bound(actorSeed, 0, N - 1) : _indexOf(fh.getBooking(id).organiser);
        if (signed) {
            FullHouse.Action memory act = _action(FullHouse.ActionKind.CancelBooking, id, i, address(0), 0);
            bytes memory sig = _signAction(i, act);
            try fh.executeAction(act, sig) {
                calls["cancelBooking.signed"]++;
            } catch {}
        } else {
            vm.prank(actors[i]);
            try fh.cancelBooking(id) {
                calls["cancelBooking"]++;
            } catch {}
        }
        _afterCall();
    }

    function expire(uint256 bookingSeed) external {
        uint256 id = _target(bookingSeed);
        if (id == 0) return;
        // half the time, let the clock run out on this booking first (otherwise expiry is rarely reached)
        uint64 deadline = fh.getBooking(id).deadline;
        if (bookingSeed % 2 == 0 && block.timestamp < deadline) vm.warp(deadline);
        try fh.expire(id) {
            calls["expire"]++;
        } catch {}
        _afterCall();
    }

    function cover(uint256 bookingSeed) external {
        uint256 id = _target(bookingSeed);
        if (id == 0) return;
        FullHouse.Booking memory b = fh.getBooking(id);
        uint256 o = _indexOf(b.organiser);
        if (b.paidSeats >= b.seats) return; // nothing to cover (and the amount would underflow)
        uint256 amount = uint256(b.seats - b.paidSeats) * b.seatPrice;
        FullHouse.Auth memory a = _auth(o, amount, fh.coverNonce(id, b.paidSeats));
        try fh.coverRemaining(id, a) {
            calls["cover"]++;
            if (block.timestamp >= b.deadline) seatPaidAtOrAfterDeadline = true;
        } catch {}
        _afterCall();
    }

    function assignIou(uint256 bookingSeed, uint256 debtorSeed, uint256 seatsSeed, bool signed) external {
        uint256 id = _booking(bookingSeed);
        if (id == 0) return;
        FullHouse.Booking memory b = fh.getBooking(id);
        uint256 o = _indexOf(b.organiser);
        address debtor = actors[_bound(debtorSeed, 0, N - 1)];
        uint8 seats = uint8(_bound(seatsSeed, 1, 3));
        if (signed) {
            FullHouse.Action memory act = _action(FullHouse.ActionKind.AssignIou, id, o, debtor, seats);
            bytes memory sig = _signAction(o, act);
            try fh.executeAction(act, sig) {
                calls["assignIou.signed"]++;
            } catch {}
        } else {
            vm.prank(b.organiser);
            try fh.assignIou(id, debtor, seats) {
                calls["assignIou"]++;
            } catch {}
        }
        _afterCall();
    }

    function settleIou(uint256 bookingSeed, uint256 debtorSeed) external {
        uint256 n = fh.bookingCount();
        if (n == 0) return;
        uint256 id;
        uint256 i = N;
        uint256 start = _bound(bookingSeed, 1, n);
        for (uint256 k; k < n && i == N; ++k) {
            id = (start - 1 + k) % n + 1;
            i = _pickActor(debtorSeed, id, _owes);
        }
        if (i == N) return;
        uint256 amount = fh.iou(id, actors[i]);
        address org = fh.getBooking(id).organiser;
        FullHouse.Auth memory a = _auth(i, amount, fh.iouNonce(id, actors[i]));
        try fh.settleIou(id, a) {
            calls["settleIou"]++;
            iouPaid[actors[i]] += amount;
            iouReceived[org] += amount;
        } catch {}
        _afterCall();
    }

    function _owes(uint256 id, address a) internal view returns (bool) {
        return fh.iou(id, a) > 0;
    }

    function _hasCredit(uint256, address a) internal view returns (bool) {
        return fh.refundCredit(a) > 0;
    }

    function claim(uint256 actorSeed) external {
        uint256 i = _pickActor(actorSeed, 0, _hasCredit);
        if (i == N) i = _bound(actorSeed, 0, N - 1);
        try fh.claimRefund(actors[i]) {
            calls["claim"]++;
        } catch {}
        _afterCall();
    }

    function toggleBlacklist(uint256 actorSeed) external {
        address a = actors[_bound(actorSeed, 0, N - 1)];
        bool on = !token.isBlacklisted(a);
        if (realToken) {
            vm.startPrank(IFiatBlacklist(address(token)).blacklister());
            if (on) IFiatBlacklist(address(token)).blacklist(a);
            else IFiatBlacklist(address(token)).unBlacklist(a);
            vm.stopPrank();
        } else {
            BlacklistUSD8(address(token)).setBlacklisted(a, on);
        }
        _afterCall();
    }

    function warp(uint256 secs) external {
        vm.warp(block.timestamp + _bound(secs, 1, 4 minutes)); // short steps: bookings live long enough to fill
        _afterCall();
    }
}

/// The five invariants, shared by the mock-token suite below and the real-tUSD8 fork suite
/// (test/fork/FullHouseForkInvariant.t.sol).
abstract contract FullHouseInvariants is Test {
    IERC20 token;
    FullHouse fh;
    Handler handler;

    /// 1. The contract holds exactly the open bookings' escrow plus unclaimed refund credits.
    function invariant_1_escrowFullyAccounted() public view {
        uint256 expected;
        uint256 n = fh.bookingCount();
        for (uint256 id = 1; id <= n; ++id) {
            FullHouse.Booking memory b = fh.getBooking(id);
            if (b.status != FullHouse.Status.Open) continue;
            address[] memory payers = fh.payersOf(id);
            uint256 held;
            for (uint256 j; j < payers.length; ++j) held += fh.seatsHeld(id, payers[j]);
            assertEq(held, b.paidSeats, "paidSeats matches seats held");
            expected += held * b.seatPrice;
        }
        for (uint256 i; i < handler.actorCount(); ++i) expected += fh.refundCredit(handler.actors(i));
        assertEq(token.balanceOf(address(fh)), expected, "escrow == open shares + credits");
    }

    /// 2. Each venue holds exactly seats x price for each of its confirmed bookings, and only full bookings confirm.
    function invariant_2_venuePaidExactlyOnceWhenFull() public view {
        uint256[2] memory expected;
        uint256 n = fh.bookingCount();
        for (uint256 id = 1; id <= n; ++id) {
            FullHouse.Booking memory b = fh.getBooking(id);
            if (b.status != FullHouse.Status.Confirmed) continue;
            assertEq(b.paidSeats, b.seats, "confirmed only when full");
            expected[b.venueId == handler.venueIds(0) ? 0 : 1] += uint256(b.seats) * b.seatPrice;
        }
        assertEq(token.balanceOf(handler.payouts(0)), expected[0], "venue A paid exactly");
        assertEq(token.balanceOf(handler.payouts(1)), expected[1], "venue B paid exactly");
        assertFalse(handler.confirmedWhileNotFull(), "never confirmed while not full");
    }

    /// 3. Confirmed, Expired and Cancelled are final: a confirmed booking is never refunded, a refunded one never confirms.
    function invariant_3_finalStatesAreFinal() public view {
        assertFalse(handler.terminalStatusChanged(), "a final status changed");
    }

    /// 4. No seat (or backstop cover) is ever paid at or after the deadline.
    function invariant_4_noPaymentAfterDeadline() public view {
        assertFalse(handler.seatPaidAtOrAfterDeadline(), "paid after deadline");
    }

    /// 5. Every actor's money is accounted for: wallet + escrowed + credit + spent on confirmed bookings
    ///    + IOUs paid - IOUs received == what they started with. Nobody's share went anywhere else.
    function invariant_5_noShareLeaks() public view {
        uint256 n = fh.bookingCount();
        for (uint256 i; i < handler.actorCount(); ++i) {
            address a = handler.actors(i);
            uint256 total = token.balanceOf(a) + fh.refundCredit(a) + handler.iouPaid(a);
            for (uint256 id = 1; id <= n; ++id) {
                FullHouse.Booking memory b = fh.getBooking(id);
                if (b.status == FullHouse.Status.Open || b.status == FullHouse.Status.Confirmed) {
                    total += uint256(fh.seatsHeld(id, a)) * b.seatPrice;
                }
            }
            assertEq(total, handler.START() + handler.iouReceived(a), "actor's money accounted for");
        }
    }

    /// Not an invariant: shows the fuzzer actually reached each operation (printed with -vv).
    function invariant_zz_callSummary() public {
        string[13] memory names = [
            "create", "pay", "cancelSeat", "cancelSeat.signed", "cancelBooking", "cancelBooking.signed", "expire",
            "cover", "assignIou", "assignIou.signed", "settleIou", "claim", ""
        ];
        for (uint256 i; i < 12; ++i) {
            emit log_named_uint(names[i], handler.calls(bytes32(bytes(names[i]))));
        }
    }
}

/// The invariants on the local mock token (fast; the default and deep profiles run this).
contract FullHouseInvariantTest is FullHouseInvariants {
    function setUp() public {
        BlacklistUSD8 mock = new BlacklistUSD8();
        token = IERC20(address(mock));
        fh = new FullHouse(token);
        handler = new Handler(fh, address(mock), false);
        targetContract(address(handler));
    }
}
