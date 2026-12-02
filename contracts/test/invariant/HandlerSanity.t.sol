// SPDX-License-Identifier: MIT
pragma solidity ^0.8.26;

import {Test} from "forge-std/Test.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {FullHouse} from "../../src/FullHouse.sol";
import {BlacklistUSD8} from "../mocks/BlacklistUSD8.sol";
import {Handler} from "./FullHouseInvariant.t.sol";

/// Checks the invariant handler can actually perform each operation (a handler whose calls always revert
/// would make the invariants pass vacuously).
contract HandlerSanityTest is Test {
    function test_handlerReachesEveryOperation() public {
        BlacklistUSD8 token = new BlacklistUSD8();
        FullHouse fh = new FullHouse(IERC20(address(token)));
        Handler h = new Handler(fh, address(token), false);

        h.create(0, 0, 3, 5e6, 1); // actor0 organises 3 seats at venue A (backstop allowed)
        h.pay(1, 1);
        assertEq(h.calls("pay"), 1, "pay");
        h.cancelSeat(1, 1, true);
        assertEq(h.calls("cancelSeat.signed"), 1, "signed cancelSeat");
        h.pay(1, 1);
        h.cancelSeat(1, 1, false);
        assertEq(h.calls("cancelSeat"), 1, "cancelSeat");
        h.pay(1, 2);
        h.pay(1, 3);
        assertEq(uint8(fh.getBooking(1).status), uint8(FullHouse.Status.Confirmed), "confirmed via pay");

        h.create(1, 0, 4, 5e6, 2); // booking 2, organiser actor1
        h.cover(2);
        assertEq(h.calls("cover"), 1, "cover");
        h.assignIou(2, 2, 1, false);
        h.assignIou(2, 3, 1, true);
        assertEq(h.calls("assignIou") + h.calls("assignIou.signed"), 2, "assignIou both paths");
        h.settleIou(2, 2);
        assertEq(h.calls("settleIou"), 1, "settleIou");

        h.create(2, 1, 3, 5e6, 3); // booking 3, no-backstop venue
        h.cancelBooking(3, 2, true);
        assertEq(h.calls("cancelBooking.signed"), 1, "signed cancelBooking");
        h.create(2, 1, 3, 5e6, 4); // booking 4
        h.cancelBooking(4, 2, false);
        assertEq(h.calls("cancelBooking"), 1, "cancelBooking");

        h.create(3, 0, 3, 5e6, 5); // booking 5
        h.pay(5, 0);
        h.toggleBlacklist(0); // actor0 blacklisted
        vm.warp(block.timestamp + 25 minutes);
        h.expire(5);
        assertEq(h.calls("expire"), 1, "expire");
        assertGt(fh.refundCredit(h.actors(0)), 0, "credit created");
        h.toggleBlacklist(0);
        h.claim(0);
        assertEq(h.calls("claim"), 1, "claim");
    }
}
