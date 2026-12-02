// SPDX-License-Identifier: MIT
pragma solidity ^0.8.26;

import {Test} from "forge-std/Test.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {FullHouse} from "../../src/FullHouse.sol";
import {Signing} from "../Signing.sol";
import {OwnerWallet} from "../mocks/OwnerWallet.sol";

interface IFiatToken is IERC20 {
    function DOMAIN_SEPARATOR() external view returns (bytes32);
    function blacklister() external view returns (address);
    function blacklist(address account) external;
    function isBlacklisted(address account) external view returns (bool);
    function authorizationState(address, bytes32) external view returns (bool);
    function receiveWithAuthorization(
        address from,
        address to,
        uint256 value,
        uint256 validAfter,
        uint256 validBefore,
        bytes32 nonce,
        bytes memory signature
    ) external;
}

/// @notice FullHouse against the REAL tUSD8 on a local fork of Aevum testnet. No funds needed: `deal`
///         writes balances into the fork only.
///         Run with: forge test --match-path 'test/fork/*' --fork-url https://rpc-test.qday.info
contract FullHouseForkTest is Test {
    IFiatToken constant TUSD8 = IFiatToken(0x456569838f1d43009A91ebA4263147Afd7233483);
    uint96 constant PRICE = 0.1e6; // 0.1 tUSD8, the demo price
    bytes32 constant REF = "Table 4, Sat 8pm";

    FullHouse fh;
    address payout = makeAddr("venue-payout");
    address relayer = makeAddr("relayer");
    uint256 venueId;
    address org;
    uint256 orgKey;
    address[3] friends;
    uint256[3] keys;

    function setUp() public {
        require(block.chainid == 44005, "run with --fork-url https://rpc-test.qday.info");
        fh = new FullHouse(TUSD8);
        venueId = fh.registerVenue(payout, 15 minutes, true, "Fork Venue");
        (org, orgKey) = makeAddrAndKey("fork-organiser");
        deal(address(TUSD8), org, 10e6);
        for (uint256 i; i < 3; ++i) {
            (friends[i], keys[i]) = makeAddrAndKey(string.concat("fork-friend", vm.toString(i)));
            deal(address(TUSD8), friends[i], 1e6);
        }
    }

    function _auth(uint256 key, address from, uint256 value, bytes32 nonce) internal view returns (FullHouse.Auth memory) {
        Signing.Auth memory m;
        m.from = from;
        m.to = address(fh);
        m.value = value;
        m.validBefore = block.timestamp + 1 hours;
        m.nonce = nonce;
        FullHouse.Auth memory out;
        out.from = from;
        out.validBefore = m.validBefore;
        (out.v, out.r, out.s) = Signing.signReceive(vm, key, TUSD8.DOMAIN_SEPARATOR(), m);
        return out;
    }

    function _create(uint8 seats, bytes32 salt) internal returns (uint256) {
        bytes32 nonce = fh.createNonce(org, venueId, PRICE, seats, REF, salt);
        FullHouse.Auth memory a = _auth(orgKey, org, PRICE, nonce);
        vm.prank(relayer);
        return fh.createBooking(venueId, PRICE, seats, REF, salt, a);
    }

    function _pay(uint256 id, uint256 i) internal {
        vm.prank(relayer);
        fh.paySeat(id, _auth(keys[i], friends[i], PRICE, fh.seatNonce(id, friends[i])));
    }

    // ------------------------------------------------------------------ the three PROOF.md flows

    function test_fork_fullHouseConfirmsAndPaysVenue() public {
        uint256 id = _create(4, "confirm");
        _pay(id, 0);
        _pay(id, 1);
        assertEq(TUSD8.balanceOf(payout), 0);
        _pay(id, 2);
        assertEq(TUSD8.balanceOf(payout), 4 * uint256(PRICE));
        assertEq(TUSD8.balanceOf(address(fh)), 0);
        assertEq(uint8(fh.getBooking(id).status), uint8(FullHouse.Status.Confirmed));
        assertEq(relayer.balance, 0, "relayer used no value, only gas");
    }

    function test_fork_expiryRefundsEveryone() public {
        uint256 id = _create(4, "expire");
        _pay(id, 0);
        _pay(id, 1);
        vm.warp(fh.getBooking(id).deadline);
        fh.expire(id);
        assertEq(TUSD8.balanceOf(org), 10e6);
        assertEq(TUSD8.balanceOf(friends[0]), 1e6);
        assertEq(TUSD8.balanceOf(friends[1]), 1e6);
        assertEq(TUSD8.balanceOf(address(fh)), 0);
    }

    function test_fork_backstopIouSettle() public {
        uint256 id = _create(4, "backstop");
        _pay(id, 0);
        fh.coverRemaining(id, _auth(orgKey, org, 2 * uint256(PRICE), fh.coverNonce(id, 2)));
        assertEq(TUSD8.balanceOf(payout), 4 * uint256(PRICE));
        vm.prank(org);
        fh.assignIou(id, friends[1], 1);
        uint256 orgBefore = TUSD8.balanceOf(org);
        vm.prank(relayer);
        fh.settleIou(id, _auth(keys[1], friends[1], PRICE, fh.iouNonce(id, friends[1])));
        assertEq(TUSD8.balanceOf(org), orgBefore + PRICE);
        assertEq(fh.iou(id, friends[1]), 0);
    }

    function test_fork_gaslessCancelSeat() public {
        uint256 id = _create(4, "cancel");
        _pay(id, 0);
        FullHouse.Action memory act = FullHouse.Action({
            kind: FullHouse.ActionKind.CancelSeat,
            bookingId: id,
            bookingHash: fh.getBooking(id).bookingHash,
            signer: friends[0],
            debtor: address(0),
            seats: 0,
            nonce: 0,
            deadline: block.timestamp + 10 minutes
        });
        (uint8 v, bytes32 r, bytes32 s) = vm.sign(keys[0], fh.actionDigest(act));
        vm.prank(relayer);
        fh.executeAction(act, abi.encodePacked(r, s, v));
        assertEq(TUSD8.balanceOf(friends[0]), 1e6);
    }

    // ------------------------------------------------------------------ real-token behaviour we rely on

    /// A payer blacklisted by tUSD8's real blacklister: their refund becomes a credit, everyone else is paid.
    function test_fork_realBlacklistBecomesRefundCredit() public {
        uint256 id = _create(4, "blacklist");
        _pay(id, 0);
        _pay(id, 1);
        vm.prank(TUSD8.blacklister());
        TUSD8.blacklist(friends[0]);
        assertTrue(TUSD8.isBlacklisted(friends[0]));

        vm.warp(fh.getBooking(id).deadline);
        fh.expire(id);
        assertEq(fh.refundCredit(friends[0]), PRICE);
        assertEq(TUSD8.balanceOf(friends[1]), 1e6);
        assertEq(TUSD8.balanceOf(org), 10e6);
        assertEq(TUSD8.balanceOf(address(fh)), PRICE);
    }

    /// EIP-1271 end to end: a smart account (a contract holding tUSD8) pays a seat through FullHouse's normal
    /// v,r,s path. This only works if tUSD8 asks the payer contract to validate the signature.
    function test_fork_smartAccountPaysSeatViaEip1271() public {
        (address owner, uint256 ownerKey) = makeAddrAndKey("smart-account-owner");
        OwnerWallet wallet = new OwnerWallet(owner);
        deal(address(TUSD8), address(wallet), 1e6);
        uint256 id = _create(3, "1271");

        // the owner's EOA key signs on behalf of the wallet; `from` is the wallet contract
        vm.prank(relayer);
        fh.paySeat(id, _auth(ownerKey, address(wallet), PRICE, fh.seatNonce(id, address(wallet))));
        assertEq(fh.seatsHeld(id, address(wallet)), 1);
        assertEq(TUSD8.balanceOf(address(wallet)), 1e6 - PRICE);

        // and the same wallet can take it back with a signed action (FullHouse's own 1271 check)
        FullHouse.Action memory act = FullHouse.Action({
            kind: FullHouse.ActionKind.CancelSeat,
            bookingId: id,
            bookingHash: fh.getBooking(id).bookingHash,
            signer: address(wallet),
            debtor: address(0),
            seats: 0,
            nonce: 0,
            deadline: block.timestamp + 10 minutes
        });
        (uint8 v, bytes32 r, bytes32 s) = vm.sign(ownerKey, fh.actionDigest(act));
        fh.executeAction(act, abi.encodePacked(r, s, v));
        assertEq(TUSD8.balanceOf(address(wallet)), 1e6);
    }

    /// The `bytes signature` overload USDC added in v2.2 exists on tUSD8 and accepts a 1271 payer.
    function test_fork_bytesSignatureOverloadExists() public {
        (address owner, uint256 ownerKey) = makeAddrAndKey("overload-owner");
        OwnerWallet wallet = new OwnerWallet(owner);
        deal(address(TUSD8), address(wallet), 1e6);
        address to = makeAddr("receiver");
        bytes32 nonce = keccak256("overload");
        uint256 validBefore = block.timestamp + 1 hours;
        bytes memory sig = _bytesSig(ownerKey, address(wallet), to, nonce, validBefore);
        vm.prank(to);
        TUSD8.receiveWithAuthorization(address(wallet), to, 0.5e6, 0, validBefore, nonce, sig);
        assertEq(TUSD8.balanceOf(to), 0.5e6);
        assertTrue(TUSD8.authorizationState(address(wallet), nonce));
    }

    function _bytesSig(uint256 key, address from, address to, bytes32 nonce, uint256 validBefore)
        internal
        view
        returns (bytes memory)
    {
        Signing.Auth memory m;
        m.from = from;
        m.to = to;
        m.value = 0.5e6;
        m.validBefore = validBefore;
        m.nonce = nonce;
        (uint8 v, bytes32 r, bytes32 s) = Signing.signReceive(vm, key, TUSD8.DOMAIN_SEPARATOR(), m);
        return abi.encodePacked(r, s, v);
    }

    /// Control for the two tests above: a 1271 wallet rejects a signature by someone other than its owner,
    /// so the payments above passed because tUSD8 asked the wallet, not because it skipped the check.
    function test_fork_smartAccountRejectsStrangerSignature() public {
        (address owner,) = makeAddrAndKey("smart-account-owner-2");
        (, uint256 strangerKey) = makeAddrAndKey("stranger");
        OwnerWallet wallet = new OwnerWallet(owner);
        deal(address(TUSD8), address(wallet), 1e6);
        uint256 id = _create(3, "1271-reject");
        FullHouse.Auth memory a = _auth(strangerKey, address(wallet), PRICE, fh.seatNonce(id, address(wallet)));
        vm.expectRevert(bytes("FiatTokenV2: invalid signature")); // tUSD8 asked the wallet; the wallet said no
        fh.paySeat(id, a);
        assertEq(TUSD8.balanceOf(address(wallet)), 1e6);
    }
}
