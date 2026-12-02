// SPDX-License-Identifier: MIT
pragma solidity ^0.8.26;

import {Test} from "forge-std/Test.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {FullHouse} from "../src/FullHouse.sol";
import {MockUSD8} from "../src/mocks/MockUSD8.sol";
import {BlacklistUSD8} from "./mocks/BlacklistUSD8.sol";
import {Signing} from "./Signing.sol";
import {MockSmartAccount} from "./mocks/MockSmartAccount.sol";
import {Nonces} from "@openzeppelin/contracts/utils/Nonces.sol";

/// @dev Shared setup and signing helpers. Every payer signs exactly what a wallet would sign.
abstract contract FullHouseBase is Test {
    BlacklistUSD8 token;
    FullHouse fh;

    address venueAdmin = makeAddr("venueAdmin");
    address payout = makeAddr("payout");
    address relayer = makeAddr("relayer");

    address org;
    uint256 orgKey;
    address[5] friends;
    uint256[5] friendKeys;

    uint96 constant PRICE = 10e6; // 10 tUSD8 per seat
    uint32 constant HOLD = 30 minutes;
    bytes32 constant REF = "Table 4, Sat 8pm";
    uint256 venueId;

    function setUp() public virtual {
        token = new BlacklistUSD8();
        fh = new FullHouse(IERC20(address(token)));
        (org, orgKey) = makeAddrAndKey("organiser");
        token.mint(org, 1_000e6);
        for (uint256 i; i < friends.length; ++i) {
            (friends[i], friendKeys[i]) = makeAddrAndKey(string.concat("friend", vm.toString(i)));
            token.mint(friends[i], 100e6);
        }
        vm.prank(venueAdmin);
        venueId = fh.registerVenue(payout, HOLD, true, "The Corner Table");
    }

    // ---- signing helpers

    function _auth(uint256 key, uint256 value, bytes32 nonce) internal view returns (FullHouse.Auth memory a) {
        address from = vm.addr(key);
        uint256 validBefore = block.timestamp + 1 hours;
        (uint8 v, bytes32 r, bytes32 s) = Signing.signReceive(
            vm,
            key,
            token.DOMAIN_SEPARATOR(),
            Signing.Auth({
                from: from, to: address(fh), value: value, validAfter: 0, validBefore: validBefore, nonce: nonce
            })
        );
        a = FullHouse.Auth({from: from, validAfter: 0, validBefore: validBefore, v: v, r: r, s: s});
    }

    function _create(uint8 seats) internal returns (uint256 id) {
        return _createWith(seats, PRICE, bytes32("salt"));
    }

    function _createWith(uint8 seats, uint96 price, bytes32 salt) internal returns (uint256 id) {
        FullHouse.Auth memory a = _auth(orgKey, price, fh.createNonce(org, venueId, price, seats, REF, salt));
        vm.prank(relayer);
        id = fh.createBooking(venueId, price, seats, REF, salt, a);
    }

    function _pay(uint256 id, uint256 i) internal {
        FullHouse.Auth memory a = _auth(friendKeys[i], PRICE, fh.seatNonce(id, friends[i]));
        vm.prank(relayer);
        fh.paySeat(id, a);
    }

    function _status(uint256 id) internal view returns (FullHouse.Status) {
        return fh.getBooking(id).status;
    }
}

contract FullHouseVenueTest is FullHouseBase {
    function test_registerVenue_storesTermsAndAdmin() public view {
        FullHouse.Venue memory v = fh.getVenue(venueId);
        assertEq(v.admin, venueAdmin);
        assertEq(v.payout, payout);
        assertEq(v.holdWindow, HOLD);
        assertTrue(v.allowBackstop);
        assertTrue(v.active);
        assertEq(v.name, "The Corner Table");
        assertEq(fh.venueCount(), 1);
    }

    function test_registerVenue_reverts() public {
        vm.expectRevert(FullHouse.ZeroAddress.selector);
        fh.registerVenue(address(0), HOLD, true, "x");
        vm.expectRevert(FullHouse.BadHoldWindow.selector);
        fh.registerVenue(payout, 59, true, "x");
        vm.expectRevert(FullHouse.BadHoldWindow.selector);
        fh.registerVenue(payout, 24 hours + 1, true, "x");
        vm.expectRevert(FullHouse.BadName.selector);
        fh.registerVenue(payout, HOLD, true, "");
        vm.expectRevert(FullHouse.BadName.selector);
        fh.registerVenue(payout, HOLD, true, string(new bytes(65)));
    }

    function test_updateVenue_onlyAdmin() public {
        vm.expectRevert(FullHouse.NotVenueAdmin.selector);
        fh.updateVenue(venueId, payout, HOLD, false, true);

        address newPayout = makeAddr("newPayout");
        vm.prank(venueAdmin);
        fh.updateVenue(venueId, newPayout, 1 hours, false, false);
        FullHouse.Venue memory v = fh.getVenue(venueId);
        assertEq(v.payout, newPayout);
        assertEq(v.holdWindow, 1 hours);
        assertFalse(v.allowBackstop);
        assertFalse(v.active);
    }

    function test_updateVenue_reverts() public {
        vm.startPrank(venueAdmin);
        vm.expectRevert(FullHouse.ZeroAddress.selector);
        fh.updateVenue(venueId, address(0), HOLD, true, true);
        vm.expectRevert(FullHouse.BadHoldWindow.selector);
        fh.updateVenue(venueId, payout, 0, true, true);
        vm.stopPrank();
    }

    function test_constructor_rejectsZeroToken() public {
        vm.expectRevert(FullHouse.ZeroAddress.selector);
        new FullHouse(IERC20(address(0)));
    }
}

contract FullHouseBookingTest is FullHouseBase {
    // ---------------------------------------------------------------- create

    function test_create_paysOrganiserSeatAndOpens() public {
        uint256 t0 = block.timestamp;
        uint256 id = _create(4);
        FullHouse.Booking memory b = fh.getBooking(id);
        assertEq(id, 1);
        assertEq(b.organiser, org);
        assertEq(b.seats, 4);
        assertEq(b.paidSeats, 1);
        assertEq(b.seatPrice, PRICE);
        assertEq(b.deadline, t0 + HOLD);
        assertEq(b.ref, REF);
        assertTrue(b.allowBackstop);
        assertEq(uint8(b.status), uint8(FullHouse.Status.Open));
        assertEq(fh.seatsHeld(id, org), 1);
        assertEq(token.balanceOf(address(fh)), PRICE);
        assertEq(token.balanceOf(org), 1_000e6 - PRICE);
        assertEq(fh.payersOf(id).length, 1);
    }

    function test_create_reverts() public {
        FullHouse.Auth memory a = _auth(orgKey, PRICE, bytes32(0));
        vm.expectRevert(FullHouse.UnknownVenue.selector);
        fh.createBooking(99, PRICE, 4, REF, "s", a);
        vm.expectRevert(FullHouse.BadSeats.selector);
        fh.createBooking(venueId, PRICE, 1, REF, "s", a);
        vm.expectRevert(FullHouse.BadSeats.selector);
        fh.createBooking(venueId, PRICE, 17, REF, "s", a);
        vm.expectRevert(FullHouse.ZeroPrice.selector);
        fh.createBooking(venueId, 0, 4, REF, "s", a);
        a.from = address(0);
        vm.expectRevert(FullHouse.ZeroAddress.selector);
        fh.createBooking(venueId, PRICE, 4, REF, "s", a);

        vm.prank(venueAdmin);
        fh.updateVenue(venueId, payout, HOLD, true, false);
        FullHouse.Auth memory valid = _auth(orgKey, PRICE, bytes32(0)); // build before expectRevert
        vm.expectRevert(FullHouse.VenueInactive.selector);
        fh.createBooking(venueId, PRICE, 4, REF, "s", valid);
    }

    /// The attack the create nonce exists for: a relayer reuses the organiser's signature to open a booking
    /// with other terms (fewer seats, or another venue it controls) and pockets the organiser's money.
    function test_create_signatureCannotBeReusedWithOtherTerms() public {
        bytes32 salt = "s";
        FullHouse.Auth memory a = _auth(orgKey, PRICE, fh.createNonce(org, venueId, PRICE, 4, REF, salt));

        vm.prank(relayer);
        uint256 evilVenue = fh.registerVenue(relayer, HOLD, true, "Relayer's Bar");

        vm.startPrank(relayer);
        vm.expectRevert(MockUSD8.InvalidSignature.selector);
        fh.createBooking(evilVenue, PRICE, 4, REF, salt, a); // other venue
        vm.expectRevert(MockUSD8.InvalidSignature.selector);
        fh.createBooking(venueId, PRICE, 2, REF, salt, a); // other seat count
        vm.expectRevert(MockUSD8.InvalidSignature.selector);
        fh.createBooking(venueId, PRICE, 4, "Other table", salt, a); // other ref
        vm.expectRevert(MockUSD8.InvalidSignature.selector);
        fh.createBooking(venueId, PRICE, 4, REF, "other salt", a); // other salt
        fh.createBooking(venueId, PRICE, 4, REF, salt, a); // the real terms work
        vm.expectRevert(MockUSD8.AuthorizationUsedAlready.selector);
        fh.createBooking(venueId, PRICE, 4, REF, salt, a); // and only once
        vm.stopPrank();
        assertEq(fh.bookingCount(), 1);
    }

    function test_create_usesVenueTermsAtCreation() public {
        uint256 id = _create(3);
        vm.prank(venueAdmin);
        fh.updateVenue(venueId, payout, 2 hours, false, true);
        FullHouse.Booking memory b = fh.getBooking(id);
        assertEq(b.deadline, block.timestamp + HOLD, "deadline is fixed at creation");
        assertTrue(b.allowBackstop, "backstop is fixed at creation");
    }

    // ---------------------------------------------------------------- pay + confirm

    function test_pay_lastSeatPaysVenueInSameTx() public {
        uint256 id = _create(3);
        _pay(id, 0);
        assertEq(token.balanceOf(payout), 0, "venue is never paid partially");
        assertEq(uint8(_status(id)), uint8(FullHouse.Status.Open));

        FullHouse.Auth memory a = _auth(friendKeys[1], PRICE, fh.seatNonce(id, friends[1]));
        vm.expectEmit(true, true, false, true, address(fh));
        emit FullHouse.BookingConfirmed(id, payout, 3 * uint256(PRICE));
        vm.prank(relayer);
        fh.paySeat(id, a);

        assertEq(token.balanceOf(payout), 3 * uint256(PRICE));
        assertEq(token.balanceOf(address(fh)), 0);
        assertEq(uint8(_status(id)), uint8(FullHouse.Status.Confirmed));
        assertEq(fh.getBooking(id).paidSeats, 3);
    }

    /// Shows the relayer, not the payer, submits the payment and holds no tokens. It does NOT prove the payer
    /// needs no gas (a prank skips gas accounting): the real proof is the Aevum tx in docs/PROOF.md section 0.
    function test_pay_relayerSubmitsForPayer() public {
        uint256 id = _create(2);
        address friend = friends[0];
        vm.deal(friend, 0);
        assertEq(token.balanceOf(relayer), 0);
        _pay(id, 0);
        assertEq(friend.balance, 0);
        assertEq(token.balanceOf(relayer), 0);
        assertEq(token.balanceOf(friend), 100e6 - PRICE);
    }

    function test_pay_revertsOnDoublePay() public {
        uint256 id = _create(4);
        _pay(id, 0);
        FullHouse.Auth memory a = _auth(friendKeys[0], PRICE, fh.seatNonce(id, friends[0]));
        vm.expectRevert(FullHouse.AlreadyPaid.selector);
        fh.paySeat(id, a);
    }

    function test_pay_organiserCannotPayASecondSeat() public {
        uint256 id = _create(4);
        FullHouse.Auth memory a = _auth(orgKey, PRICE, fh.seatNonce(id, org));
        vm.expectRevert(FullHouse.AlreadyPaid.selector);
        fh.paySeat(id, a);
    }

    function test_pay_revertsAtAndAfterDeadline() public {
        uint256 id = _create(4);
        uint64 deadline = fh.getBooking(id).deadline;
        FullHouse.Auth memory a = _auth(friendKeys[0], PRICE, fh.seatNonce(id, friends[0]));
        vm.warp(deadline);
        vm.expectRevert(FullHouse.DeadlinePassed.selector);
        fh.paySeat(id, a);
        vm.warp(deadline - 1);
        fh.paySeat(id, a); // one second before is fine
    }

    function test_pay_revertsOnUnknownOrClosedBooking() public {
        FullHouse.Auth memory a = _auth(friendKeys[0], PRICE, fh.seatNonce(42, friends[0]));
        vm.expectRevert(FullHouse.NotOpen.selector);
        fh.paySeat(42, a);

        uint256 id = _create(2);
        _pay(id, 0); // confirms
        FullHouse.Auth memory b = _auth(friendKeys[1], PRICE, fh.seatNonce(id, friends[1]));
        vm.expectRevert(FullHouse.NotOpen.selector);
        fh.paySeat(id, b);
    }

    /// The attack the seat nonce exists for: a friend's signature for booking A, replayed into booking B
    /// with the same price.
    function test_pay_signatureBoundToOneBooking() public {
        uint256 a = _createWith(4, PRICE, "a");
        uint256 b = _createWith(4, PRICE, "b");
        FullHouse.Auth memory sigForA = _auth(friendKeys[0], PRICE, fh.seatNonce(a, friends[0]));
        vm.expectRevert(MockUSD8.InvalidSignature.selector);
        fh.paySeat(b, sigForA);
        fh.paySeat(a, sigForA);
        assertEq(fh.seatsHeld(a, friends[0]), 1);
        assertEq(fh.seatsHeld(b, friends[0]), 0);
    }

    function test_pay_signatureNamesThePayer() public {
        uint256 id = _create(4);
        FullHouse.Auth memory a = _auth(friendKeys[0], PRICE, fh.seatNonce(id, friends[0]));
        a.from = friends[1]; // claim someone else signed it
        vm.expectRevert(MockUSD8.InvalidSignature.selector);
        fh.paySeat(id, a);
    }

    function test_pay_wrongPriceSignatureFails() public {
        uint256 id = _create(4);
        FullHouse.Auth memory a = _auth(friendKeys[0], PRICE - 1, fh.seatNonce(id, friends[0]));
        vm.expectRevert(MockUSD8.InvalidSignature.selector);
        fh.paySeat(id, a);
    }

    function test_pay_noFundsMeansNoSeat() public {
        uint256 id = _create(4);
        address broke = friends[0];
        vm.prank(broke);
        token.transfer(address(1), 100e6);
        FullHouse.Auth memory a = _auth(friendKeys[0], PRICE, fh.seatNonce(id, broke));
        vm.expectRevert(); // ERC20InsufficientBalance
        fh.paySeat(id, a);
        assertEq(fh.getBooking(id).paidSeats, 1);
    }

    // ---------------------------------------------------------------- cancel seat

    function test_cancelSeat_refundsAndReopens() public {
        uint256 id = _create(3);
        _pay(id, 0);
        vm.prank(friends[0]);
        fh.cancelSeat(id);
        assertEq(token.balanceOf(friends[0]), 100e6);
        assertEq(fh.seatsHeld(id, friends[0]), 0);
        assertEq(fh.getBooking(id).paidSeats, 1);
        assertEq(fh.payersOf(id).length, 1);
        assertEq(token.balanceOf(address(fh)), PRICE);
    }

    function test_cancelSeat_canPayAgainWithFreshNonce() public {
        uint256 id = _create(3);
        FullHouse.Auth memory first = _auth(friendKeys[0], PRICE, fh.seatNonce(id, friends[0]));
        fh.paySeat(id, first);
        vm.prank(friends[0]);
        fh.cancelSeat(id);
        // the old signature is spent; replaying it fails
        vm.expectRevert(MockUSD8.InvalidSignature.selector);
        fh.paySeat(id, first);
        // a new one over the new nonce works
        _pay(id, 0);
        assertEq(fh.seatsHeld(id, friends[0]), 1);
        assertEq(fh.payersOf(id).length, 2);
    }

    function test_cancelSeat_reverts() public {
        uint256 id = _create(2);
        vm.prank(friends[0]);
        vm.expectRevert(FullHouse.NothingToCancel.selector);
        fh.cancelSeat(id);
        vm.prank(org);
        vm.expectRevert(FullHouse.OrganiserMustCancelBooking.selector);
        fh.cancelSeat(id);
        _pay(id, 0); // confirms
        vm.prank(friends[0]);
        vm.expectRevert(FullHouse.NotOpen.selector);
        fh.cancelSeat(id);
    }

    function test_cancelSeat_allowedAfterDeadlineWhileOpen() public {
        uint256 id = _create(3);
        _pay(id, 0);
        vm.warp(block.timestamp + HOLD + 1);
        vm.prank(friends[0]);
        fh.cancelSeat(id);
        assertEq(token.balanceOf(friends[0]), 100e6);
    }

    // ---------------------------------------------------------------- cancel booking

    function test_cancelBooking_refundsEveryone() public {
        uint256 id = _create(4);
        _pay(id, 0);
        _pay(id, 1);
        vm.prank(org);
        fh.cancelBooking(id);
        assertEq(uint8(_status(id)), uint8(FullHouse.Status.Cancelled));
        assertEq(token.balanceOf(org), 1_000e6);
        assertEq(token.balanceOf(friends[0]), 100e6);
        assertEq(token.balanceOf(friends[1]), 100e6);
        assertEq(token.balanceOf(address(fh)), 0);
        assertEq(token.balanceOf(payout), 0);
    }

    function test_cancelBooking_reverts() public {
        uint256 id = _create(2);
        vm.prank(friends[0]);
        vm.expectRevert(FullHouse.NotOrganiser.selector);
        fh.cancelBooking(id);
        _pay(id, 0); // confirms
        vm.prank(org);
        vm.expectRevert(FullHouse.NotOpen.selector);
        fh.cancelBooking(id);
    }

    function test_cancelledBookingCannotConfirm() public {
        uint256 id = _create(2);
        vm.prank(org);
        fh.cancelBooking(id);
        FullHouse.Auth memory a = _auth(friendKeys[0], PRICE, fh.seatNonce(id, friends[0]));
        vm.expectRevert(FullHouse.NotOpen.selector);
        fh.paySeat(id, a);
    }

    // ---------------------------------------------------------------- expire

    function test_expire_refundsEveryoneInOneTx() public {
        uint256 id = _create(5);
        _pay(id, 0);
        _pay(id, 1);
        _pay(id, 2);
        vm.warp(fh.getBooking(id).deadline);
        vm.prank(makeAddr("anyone"));
        fh.expire(id);
        assertEq(uint8(_status(id)), uint8(FullHouse.Status.Expired));
        assertEq(token.balanceOf(org), 1_000e6);
        for (uint256 i; i < 3; ++i) {
            assertEq(token.balanceOf(friends[i]), 100e6);
            assertEq(fh.seatsHeld(id, friends[i]), 0);
        }
        assertEq(token.balanceOf(address(fh)), 0);
    }

    function test_expire_reverts() public {
        uint256 id = _create(3);
        vm.warp(fh.getBooking(id).deadline - 1);
        vm.expectRevert(FullHouse.DeadlineNotReached.selector);
        fh.expire(id);
        vm.warp(fh.getBooking(id).deadline);
        fh.expire(id);
        vm.expectRevert(FullHouse.NotOpen.selector);
        fh.expire(id); // twice
    }

    function test_confirmedBookingCannotExpire() public {
        uint256 id = _create(2);
        _pay(id, 0);
        vm.warp(block.timestamp + HOLD + 1);
        vm.expectRevert(FullHouse.NotOpen.selector);
        fh.expire(id);
        assertEq(token.balanceOf(payout), 2 * uint256(PRICE));
    }

    // ---------------------------------------------------------------- refund fallback

    function test_refund_blacklistedPayerGetsCreditOthersStillRefunded() public {
        uint256 id = _create(4);
        _pay(id, 0);
        _pay(id, 1);
        token.setBlacklisted(friends[0], true);

        vm.warp(fh.getBooking(id).deadline);
        vm.expectEmit(true, true, false, true, address(fh));
        emit FullHouse.RefundCredited(id, friends[0], PRICE);
        fh.expire(id);

        assertEq(token.balanceOf(org), 1_000e6, "organiser refunded");
        assertEq(token.balanceOf(friends[1]), 100e6, "other friend refunded");
        assertEq(fh.refundCredit(friends[0]), PRICE, "blocked friend credited");
        assertEq(token.balanceOf(address(fh)), PRICE, "credit stays in escrow");

        vm.expectRevert(); // still blacklisted
        fh.claimRefund(friends[0]);

        token.setBlacklisted(friends[0], false);
        vm.prank(relayer); // anyone can trigger it; the money goes to the friend
        fh.claimRefund(friends[0]);
        assertEq(token.balanceOf(friends[0]), 100e6);
        assertEq(fh.refundCredit(friends[0]), 0);
        assertEq(token.balanceOf(address(fh)), 0);

        vm.expectRevert(FullHouse.NothingToClaim.selector);
        fh.claimRefund(friends[0]);
    }

    function test_confirm_blacklistedPayoutBlocksConfirmationNotRefunds() public {
        uint256 id = _create(2);
        token.setBlacklisted(payout, true);
        FullHouse.Auth memory a = _auth(friendKeys[0], PRICE, fh.seatNonce(id, friends[0]));
        vm.expectRevert(abi.encodeWithSelector(BlacklistUSD8.Blacklisted.selector, payout));
        fh.paySeat(id, a);
        vm.warp(fh.getBooking(id).deadline);
        fh.expire(id);
        assertEq(token.balanceOf(org), 1_000e6);
    }
}

contract FullHouseBackstopTest is FullHouseBase {
    function _cover(uint256 id) internal {
        FullHouse.Booking memory b = fh.getBooking(id);
        uint256 amount = uint256(b.seats - b.paidSeats) * b.seatPrice;
        FullHouse.Auth memory a = _auth(orgKey, amount, fh.coverNonce(id, b.paidSeats));
        vm.prank(relayer);
        fh.coverRemaining(id, a);
    }

    function test_cover_paysRestAndConfirms() public {
        uint256 id = _create(5);
        _pay(id, 0);
        _pay(id, 1);
        _cover(id);
        FullHouse.Booking memory b = fh.getBooking(id);
        assertEq(uint8(b.status), uint8(FullHouse.Status.Confirmed));
        assertEq(b.backstopSeats, 2);
        assertEq(b.paidSeats, 5);
        assertEq(fh.seatsHeld(id, org), 3);
        assertEq(token.balanceOf(payout), 5 * uint256(PRICE));
        assertEq(token.balanceOf(org), 1_000e6 - 3 * uint256(PRICE));
        assertEq(token.balanceOf(address(fh)), 0);
    }

    function test_cover_reverts() public {
        uint256 id = _create(4);
        FullHouse.Auth memory notOrg = _auth(friendKeys[0], 3 * uint256(PRICE), fh.coverNonce(id, 1));
        vm.expectRevert(FullHouse.NotOrganiser.selector);
        fh.coverRemaining(id, notOrg);

        vm.warp(fh.getBooking(id).deadline);
        FullHouse.Auth memory a = _auth(orgKey, 3 * uint256(PRICE), fh.coverNonce(id, 1));
        vm.expectRevert(FullHouse.DeadlinePassed.selector);
        fh.coverRemaining(id, a);
    }

    function test_cover_notAllowedByVenue() public {
        vm.prank(venueAdmin);
        uint256 strictVenue = fh.registerVenue(payout, HOLD, false, "No Backstop");
        FullHouse.Auth memory c = _auth(orgKey, PRICE, fh.createNonce(org, strictVenue, PRICE, 3, REF, "s"));
        uint256 id = fh.createBooking(strictVenue, PRICE, 3, REF, "s", c);
        FullHouse.Auth memory a = _auth(orgKey, 2 * uint256(PRICE), fh.coverNonce(id, 1));
        vm.expectRevert(FullHouse.BackstopNotAllowed.selector);
        fh.coverRemaining(id, a);
    }

    function test_cover_staleSignatureAfterCountChanges() public {
        uint256 id = _create(4);
        // organiser signs "cover 3 seats" while 1 is paid
        FullHouse.Auth memory stale = _auth(orgKey, 3 * uint256(PRICE), fh.coverNonce(id, 1));
        _pay(id, 0); // now 2 are paid, 2 missing
        vm.expectRevert(MockUSD8.InvalidSignature.selector);
        fh.coverRemaining(id, stale);
    }

    function test_iou_assignAndSettle() public {
        uint256 id = _create(4);
        _pay(id, 0);
        _cover(id); // 2 seats covered
        vm.startPrank(org);
        fh.assignIou(id, friends[1], 1);
        fh.assignIou(id, friends[2], 1);
        vm.expectRevert(FullHouse.TooManyIouSeats.selector);
        fh.assignIou(id, friends[3], 1);
        vm.stopPrank();
        assertEq(fh.iou(id, friends[1]), PRICE);

        uint256 orgBefore = token.balanceOf(org);
        FullHouse.Auth memory a = _auth(friendKeys[1], PRICE, fh.iouNonce(id, friends[1]));
        vm.prank(relayer);
        fh.settleIou(id, a);
        assertEq(fh.iou(id, friends[1]), 0);
        assertEq(token.balanceOf(org), orgBefore + PRICE);
        assertEq(token.balanceOf(friends[1]), 100e6 - PRICE);
        assertEq(token.balanceOf(address(fh)), 0);

        vm.expectRevert(FullHouse.NoIou.selector);
        fh.settleIou(id, a);
    }

    function test_iou_reassignAfterSettleUsesFreshNonce() public {
        uint256 id = _create(4);
        _cover(id); // 3 seats covered
        vm.prank(org);
        fh.assignIou(id, friends[0], 1);
        fh.settleIou(id, _auth(friendKeys[0], PRICE, fh.iouNonce(id, friends[0])));
        vm.prank(org);
        fh.assignIou(id, friends[0], 1); // same amount owed again
        fh.settleIou(id, _auth(friendKeys[0], PRICE, fh.iouNonce(id, friends[0])));
        assertEq(token.balanceOf(friends[0]), 100e6 - 2 * uint256(PRICE));
    }

    function test_iou_reverts() public {
        uint256 id = _create(3);
        vm.prank(friends[0]);
        vm.expectRevert(FullHouse.NotOrganiser.selector);
        fh.assignIou(id, friends[1], 1);
        vm.prank(org);
        vm.expectRevert(FullHouse.NotBackstopped.selector);
        fh.assignIou(id, friends[1], 1);
        _cover(id);
        vm.startPrank(org);
        vm.expectRevert(FullHouse.BadDebtor.selector);
        fh.assignIou(id, org, 1);
        vm.expectRevert(FullHouse.BadDebtor.selector);
        fh.assignIou(id, address(0), 1);
        vm.expectRevert(FullHouse.TooManyIouSeats.selector);
        fh.assignIou(id, friends[1], 0);
        vm.expectRevert(FullHouse.TooManyIouSeats.selector);
        fh.assignIou(id, friends[1], 3);
        vm.stopPrank();
    }

    function test_iou_wrongSignerCannotSettle() public {
        uint256 id = _create(3);
        _cover(id);
        vm.prank(org);
        fh.assignIou(id, friends[0], 1);
        FullHouse.Auth memory a = _auth(friendKeys[1], PRICE, fh.iouNonce(id, friends[0]));
        a.from = friends[0];
        vm.expectRevert(MockUSD8.InvalidSignature.selector);
        fh.settleIou(id, a);
    }
}

contract FullHouseActionTest is FullHouseBase {
    // -------- helpers

    function _action(FullHouse.ActionKind kind, uint256 id, address signer, address debtor, uint8 seats)
        internal
        view
        returns (FullHouse.Action memory)
    {
        return FullHouse.Action({
            kind: kind,
            bookingId: id,
            bookingHash: fh.getBooking(id).bookingHash,
            signer: signer,
            debtor: debtor,
            seats: seats,
            nonce: fh.nonces(signer),
            deadline: block.timestamp + 10 minutes
        });
    }

    /// Signs the way a wallet's eth_signTypedData_v4 does: EIP-712 over the "FullHouse"/"1" domain.
    function _sign(uint256 key, FullHouse.Action memory act) internal view returns (bytes memory) {
        bytes32 structHash = keccak256(
            abi.encode(
                fh.ACTION_TYPEHASH(),
                act.kind,
                act.bookingId,
                act.bookingHash,
                act.signer,
                act.debtor,
                act.seats,
                act.nonce,
                act.deadline
            )
        );
        (uint8 v, bytes32 r, bytes32 s) =
            vm.sign(key, keccak256(abi.encodePacked("\x19\x01", fh.DOMAIN_SEPARATOR(), structHash)));
        return abi.encodePacked(r, s, v);
    }

    function _cancelSeatSigned(uint256 id, uint256 i) internal returns (FullHouse.Action memory act, bytes memory sig) {
        act = _action(FullHouse.ActionKind.CancelSeat, id, friends[i], address(0), 0);
        sig = _sign(friendKeys[i], act);
        vm.prank(relayer);
        fh.executeAction(act, sig);
    }

    function _cover(uint256 id) internal {
        FullHouse.Booking memory b = fh.getBooking(id);
        uint256 amount = uint256(b.seats - b.paidSeats) * b.seatPrice;
        fh.coverRemaining(id, _auth(orgKey, amount, fh.coverNonce(id, b.paidSeats)));
    }

    // -------- happy paths: nobody below holds any gas token

    function test_action_domainMatchesWhatWalletsSign() public view {
        bytes32 expected = keccak256(
            abi.encode(
                keccak256("EIP712Domain(string name,string version,uint256 chainId,address verifyingContract)"),
                keccak256("FullHouse"),
                keccak256("1"),
                block.chainid,
                address(fh)
            )
        );
        assertEq(fh.DOMAIN_SEPARATOR(), expected);
        FullHouse.Action memory act = _action(FullHouse.ActionKind.CancelSeat, 1, friends[0], address(0), 0);
        bytes32 structHash = keccak256(
            abi.encode(
                fh.ACTION_TYPEHASH(),
                act.kind,
                act.bookingId,
                act.bookingHash,
                act.signer,
                act.debtor,
                act.seats,
                act.nonce,
                act.deadline
            )
        );
        assertEq(fh.actionDigest(act), keccak256(abi.encodePacked("\x19\x01", expected, structHash)));
    }

    function test_action_gaslessCancelSeat() public {
        uint256 id = _create(3);
        _pay(id, 0);
        vm.deal(friends[0], 0);

        vm.expectEmit(true, true, true, true, address(fh));
        emit FullHouse.ActionExecuted(friends[0], FullHouse.ActionKind.CancelSeat, id, 0);
        _cancelSeatSigned(id, 0);

        assertEq(token.balanceOf(friends[0]), 100e6, "money back without gas");
        assertEq(friends[0].balance, 0);
        assertEq(fh.seatsHeld(id, friends[0]), 0);
        assertEq(fh.nonces(friends[0]), 1);
        _pay(id, 0); // and can rejoin with a fresh seat signature
        assertEq(fh.seatsHeld(id, friends[0]), 1);
    }

    function test_action_gaslessCancelBooking() public {
        uint256 id = _create(4);
        _pay(id, 0);
        _pay(id, 1);
        vm.deal(org, 0);
        FullHouse.Action memory act = _action(FullHouse.ActionKind.CancelBooking, id, org, address(0), 0);
        vm.prank(relayer);
        fh.executeAction(act, _sign(orgKey, act));
        assertEq(uint8(_status(id)), uint8(FullHouse.Status.Cancelled));
        assertEq(token.balanceOf(org), 1_000e6);
        assertEq(token.balanceOf(friends[0]), 100e6);
        assertEq(token.balanceOf(friends[1]), 100e6);
        assertEq(token.balanceOf(address(fh)), 0);
    }

    function test_action_gaslessAssignIou() public {
        uint256 id = _create(3);
        _cover(id);
        FullHouse.Action memory act = _action(FullHouse.ActionKind.AssignIou, id, org, friends[2], 2);
        vm.prank(relayer);
        fh.executeAction(act, _sign(orgKey, act));
        assertEq(fh.iou(id, friends[2]), 2 * uint256(PRICE));
        assertEq(fh.getBooking(id).iouSeats, 2);
    }

    // -------- the five required rejections

    function test_action_replayOfUsedActionFails() public {
        uint256 id = _create(3);
        _pay(id, 0);
        (FullHouse.Action memory act, bytes memory sig) = _cancelSeatSigned(id, 0);
        _pay(id, 0); // rejoins; replaying the old cancel must not kick them out again
        vm.expectRevert(abi.encodeWithSelector(Nonces.InvalidAccountNonce.selector, friends[0], 1));
        fh.executeAction(act, sig);
        assertEq(fh.seatsHeld(id, friends[0]), 1);
    }

    /// A relayer that bumps the nonce field to the signer's next nonce must not get a second use out of a
    /// signature: the nonce is part of what was signed.
    function test_action_replayWithBumpedNonceFails() public {
        uint256 id = _create(3);
        _pay(id, 0);
        (FullHouse.Action memory act, bytes memory sig) = _cancelSeatSigned(id, 0);
        _pay(id, 0); // rejoins
        act.nonce = fh.nonces(friends[0]); // 1: the nonce the contract would accept next
        vm.expectRevert(FullHouse.BadActionSignature.selector);
        fh.executeAction(act, sig);
        assertEq(fh.seatsHeld(id, friends[0]), 1);
    }

    function test_action_wrongSignerFails() public {
        uint256 id = _create(3);
        _pay(id, 0);
        FullHouse.Action memory act = _action(FullHouse.ActionKind.CancelSeat, id, friends[0], address(0), 0);
        bytes memory sig = _sign(friendKeys[1], act); // friend 1 signs friend 0's cancel
        vm.expectRevert(FullHouse.BadActionSignature.selector);
        fh.executeAction(act, sig);
        assertEq(fh.seatsHeld(id, friends[0]), 1);
    }

    /// An action carries the booking hash it was signed for. One signed for an id before it existed (hash 0)
    /// is rejected once that id holds a real booking.
    function test_action_bookingHashMustMatch() public {
        FullHouse.Action memory early = _action(FullHouse.ActionKind.CancelBooking, 1, org, address(0), 0);
        assertEq(early.bookingHash, bytes32(0));
        bytes memory sig = _sign(orgKey, early);
        _create(3); // booking 1 now exists
        vm.expectRevert(FullHouse.BookingMismatch.selector);
        fh.executeAction(early, sig);
        assertEq(uint8(_status(1)), uint8(FullHouse.Status.Open));
    }

    function test_action_tamperedFieldsFail() public {
        uint256 a = _createWith(3, PRICE, "a");
        uint256 b = _createWith(3, PRICE, "b");
        _pay(a, 0);
        _pay(b, 0);
        FullHouse.Action memory act = _action(FullHouse.ActionKind.CancelSeat, a, friends[0], address(0), 0);
        bytes memory sig = _sign(friendKeys[0], act);
        // relayer points the signature at another booking: the hash check catches it
        act.bookingId = b;
        vm.expectRevert(FullHouse.BookingMismatch.selector);
        fh.executeAction(act, sig);
        // and if it also swaps in the other booking's hash, the signature no longer matches
        act.bookingHash = fh.getBooking(b).bookingHash;
        vm.expectRevert(FullHouse.BadActionSignature.selector);
        fh.executeAction(act, sig);
        assertEq(fh.seatsHeld(b, friends[0]), 1);
    }

    function test_action_expiredDeadlineFails() public {
        uint256 id = _create(3);
        _pay(id, 0);
        FullHouse.Action memory act = _action(FullHouse.ActionKind.CancelSeat, id, friends[0], address(0), 0);
        bytes memory sig = _sign(friendKeys[0], act);
        vm.warp(act.deadline);
        fh.executeAction(act, sig); // valid up to and including the deadline second
        uint256 id2 = _createWith(3, PRICE, "two");
        _pay(id2, 0);
        FullHouse.Action memory late = _action(FullHouse.ActionKind.CancelSeat, id2, friends[0], address(0), 0);
        bytes memory lateSig = _sign(friendKeys[0], late);
        vm.warp(late.deadline + 1);
        vm.expectRevert(FullHouse.ActionExpired.selector);
        fh.executeAction(late, lateSig);
    }

    function test_action_cancelBookingByNonOrganiserFails() public {
        uint256 id = _create(3);
        _pay(id, 0);
        FullHouse.Action memory act = _action(FullHouse.ActionKind.CancelBooking, id, friends[0], address(0), 0);
        bytes memory sig = _sign(friendKeys[0], act); // a valid signature, from the wrong person
        vm.expectRevert(FullHouse.NotOrganiser.selector);
        fh.executeAction(act, sig);
        assertEq(uint8(_status(id)), uint8(FullHouse.Status.Open));
        assertEq(fh.nonces(friends[0]), 0, "failed action does not burn the nonce");
    }

    function test_action_cancelAfterConfirmationFails() public {
        uint256 id = _create(3);
        _pay(id, 0);
        FullHouse.Action memory seatAct = _action(FullHouse.ActionKind.CancelSeat, id, friends[0], address(0), 0);
        bytes memory seatSig = _sign(friendKeys[0], seatAct);
        FullHouse.Action memory bookAct = _action(FullHouse.ActionKind.CancelBooking, id, org, address(0), 0);
        bytes memory bookSig = _sign(orgKey, bookAct);
        _pay(id, 1); // confirms; venue is paid
        vm.expectRevert(FullHouse.NotOpen.selector);
        fh.executeAction(seatAct, seatSig);
        vm.expectRevert(FullHouse.NotOpen.selector);
        fh.executeAction(bookAct, bookSig);
        assertEq(token.balanceOf(payout), 3 * uint256(PRICE));
    }

    // -------- nonce ordering, params, smart accounts

    function test_action_newerActionInvalidatesOlderUnusedOne() public {
        uint256 id = _create(3);
        _pay(id, 0);
        FullHouse.Action memory older = _action(FullHouse.ActionKind.CancelSeat, id, friends[0], address(0), 0);
        bytes memory olderSig = _sign(friendKeys[0], older);
        uint256 other = _createWith(3, PRICE, "other");
        _pay(other, 0);
        // a second action signed with the same nonce, used first
        FullHouse.Action memory newer = _action(FullHouse.ActionKind.CancelSeat, other, friends[0], address(0), 0);
        fh.executeAction(newer, _sign(friendKeys[0], newer));
        vm.expectRevert(abi.encodeWithSelector(Nonces.InvalidAccountNonce.selector, friends[0], 1));
        fh.executeAction(older, olderSig);
    }

    function test_action_cancelKindsRejectIouFields() public {
        uint256 id = _create(3);
        _pay(id, 0);
        FullHouse.Action memory act = _action(FullHouse.ActionKind.CancelSeat, id, friends[0], friends[1], 0);
        bytes memory sig = _sign(friendKeys[0], act);
        vm.expectRevert(FullHouse.BadActionParams.selector);
        fh.executeAction(act, sig);
        act = _action(FullHouse.ActionKind.CancelBooking, id, org, address(0), 1);
        sig = _sign(orgKey, act);
        vm.expectRevert(FullHouse.BadActionParams.selector);
        fh.executeAction(act, sig);
    }

    /// EIP-1271: a smart account's approval gets past the signature check (and then hits the booking rules,
    /// since this account never paid a seat). A disapproved digest is rejected.
    function test_action_smartAccountSignerUsesEip1271() public {
        uint256 id = _create(3);
        MockSmartAccount wallet = new MockSmartAccount();
        FullHouse.Action memory act = _action(FullHouse.ActionKind.CancelSeat, id, address(wallet), address(0), 0);
        vm.expectRevert(FullHouse.BadActionSignature.selector);
        fh.executeAction(act, "");
        wallet.approve(fh.actionDigest(act));
        vm.expectRevert(FullHouse.NothingToCancel.selector);
        fh.executeAction(act, "");
    }
}
