// SPDX-License-Identifier: MIT
pragma solidity ^0.8.26;

import {FullHouse} from "../src/FullHouse.sol";
import {MockUSD8} from "../src/mocks/MockUSD8.sol";
import {FullHouseBase} from "./FullHouse.t.sol";

/// Regression tests for the findings of the internal security review of 2026-12-02 (before the first deploy).
/// Each test was first written as a proof of concept that PASSED against the old code, showing the attack
/// worked; after the fix it was flipped to assert the attack fails.
contract ReviewRegressionsTest is FullHouseBase {
    /// F1 (medium): seat signatures used to name only the sequential booking id. A friend who signed for
    /// "#1" before it existed (a phishing link, or a reorg reordering two creates) paid into whatever booking
    /// became #1. Seat nonces now bind the booking hash, which is zero until the booking exists.
    function test_review_F1_seatSignatureForFutureIdCannotFillAnotherBooking() public {
        FullHouse.Auth memory friendSig = _auth(friendKeys[0], PRICE, fh.seatNonce(1, friends[0]));

        (address attacker, uint256 attackerKey) = makeAddrAndKey("attacker");
        token.mint(attacker, PRICE);
        vm.prank(attacker);
        uint256 evilVenue = fh.registerVenue(attacker, 1 hours, false, "The Corner Table");
        FullHouse.Auth memory a = _auth(attackerKey, PRICE, fh.createNonce(attacker, evilVenue, PRICE, 2, "x", "s"));
        assertEq(fh.createBooking(evilVenue, PRICE, 2, "x", "s", a), 1);

        vm.expectRevert(MockUSD8.InvalidSignature.selector);
        fh.paySeat(1, friendSig);
        assertEq(token.balanceOf(friends[0]), 100e6, "friend's money never moved");
    }

    /// F1, the reorg form: two bookings with the same price; a signature for one can't fill the other.
    function test_review_F1_seatSignatureBoundToTermsNotJustId() public {
        uint256 a = _createWith(3, PRICE, "a");
        uint256 b = _createWith(3, PRICE, "b");
        assertTrue(fh.getBooking(a).bookingHash != fh.getBooking(b).bookingHash);
        assertTrue(fh.seatNonce(a, friends[0]) != fh.seatNonce(b, friends[0]));
    }

    /// F2 (low): payAttempt was uint8, so the 256th cancel overflowed and the payer could no longer withdraw.
    function test_review_F2_manyCancelsStillWork() public {
        uint256 id = _create(3);
        for (uint256 i; i < 256; ++i) {
            _pay(id, 0);
            vm.prank(friends[0]);
            fh.cancelSeat(id);
        }
        assertEq(fh.payAttempt(id, friends[0]), 256);
        _pay(id, 0);
        vm.prank(friends[0]);
        fh.cancelSeat(id); // the 257th cancel
        assertEq(token.balanceOf(friends[0]), 100e6);
    }

    /// F3 (low): the organiser's signature didn't cover the venue's terms, so the venue could change hold window,
    /// backstop or payout between signing and inclusion. Now any change invalidates the signature.
    function test_review_F3_venueCannotChangeTermsAfterOrganiserSigns() public {
        FullHouse.Auth memory a = _auth(orgKey, PRICE, fh.createNonce(org, venueId, PRICE, 4, REF, "s"));
        vm.prank(venueAdmin);
        fh.updateVenue(venueId, payout, 1 minutes, false, true);
        vm.expectRevert(MockUSD8.InvalidSignature.selector);
        fh.createBooking(venueId, PRICE, 4, REF, "s", a);
    }

    function test_review_F3_payoutChangeAfterSigningAlsoInvalidates() public {
        FullHouse.Auth memory a = _auth(orgKey, PRICE, fh.createNonce(org, venueId, PRICE, 4, REF, "s"));
        vm.prank(venueAdmin);
        fh.updateVenue(venueId, makeAddr("elsewhere"), HOLD, true, true);
        vm.expectRevert(MockUSD8.InvalidSignature.selector);
        fh.createBooking(venueId, PRICE, 4, REF, "s", a);
    }

    /// Payout snapshot: a venue rotating its payout doesn't redirect bookings that are already open.
    function test_review_payoutFixedAtCreation() public {
        uint256 id = _create(2);
        address rotated = makeAddr("rotatedPayout");
        vm.prank(venueAdmin);
        fh.updateVenue(venueId, rotated, HOLD, true, true);
        _pay(id, 0); // confirms
        assertEq(token.balanceOf(payout), 2 * uint256(PRICE), "paid to the payout fixed at creation");
        assertEq(token.balanceOf(rotated), 0);
        assertEq(fh.getBooking(id).payout, payout);
    }
}
