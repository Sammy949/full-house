// SPDX-License-Identifier: MIT
pragma solidity ^0.8.26;

import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {FullHouse} from "../../src/FullHouse.sol";
import {FullHouseInvariants, Handler} from "../invariant/FullHouseInvariant.t.sol";

/// The same five invariants, against the REAL tUSD8 (FiatToken v2.2) on a local fork of Aevum: real EIP-3009,
/// real EIP-712 domain, real blacklist (driven through tUSD8's blacklister on the fork only).
/// Smaller budget than the mock suite: every new storage slot is fetched from the RPC.
///   forge test --match-path test/fork/FullHouseForkInvariant.t.sol --fork-url https://rpc-test.qday.info
/// forge-config: default.invariant.runs = 50
/// forge-config: default.invariant.depth = 50
contract FullHouseForkInvariantTest is FullHouseInvariants {
    address constant TUSD8 = 0x456569838f1d43009A91ebA4263147Afd7233483;

    function setUp() public {
        require(block.chainid == 44005, "run with --fork-url https://rpc-test.qday.info");
        token = IERC20(TUSD8);
        fh = new FullHouse(token);
        handler = new Handler(fh, TUSD8, true);
        targetContract(address(handler));
    }
}
