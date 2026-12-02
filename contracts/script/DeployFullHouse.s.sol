// SPDX-License-Identifier: MIT
pragma solidity ^0.8.26;

import {Script, console} from "forge-std/Script.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {FullHouse} from "../src/FullHouse.sol";

/// @notice Deploys FullHouse on Aevum testnet (or `make fork`) against the real tUSD8, then registers the
///         demo venues. The deployer becomes the venues' admin; payouts go to VENUE_PAYOUT (default: deployer).
///
///   forge script script/DeployFullHouse.s.sol --rpc-url https://rpc-test.qday.info --legacy \
///     --account aevum-deployer --broadcast
contract DeployFullHouse is Script {
    address constant AEVUM_TUSD8 = 0x456569838f1d43009A91ebA4263147Afd7233483;
    uint256 constant AEVUM = 44005;
    uint256 constant FORK = 440050;

    function run() external returns (FullHouse fh) {
        require(block.chainid == AEVUM || block.chainid == FORK, "Aevum testnet (44005) or make fork (440050) only");
        require(AEVUM_TUSD8.code.length > 0, "tUSD8 not found");

        vm.startBroadcast();
        (, address deployer,) = vm.readCallers();
        address payout = vm.envOr("VENUE_PAYOUT", deployer);

        fh = new FullHouse(IERC20(AEVUM_TUSD8));
        // 1: the everyday demo venue (fills up, backstop allowed)
        uint256 main = fh.registerVenue(payout, 15 minutes, true, "The Corner Table");
        // 2: a short hold window, so "time runs out, everyone is refunded" fits in a live demo
        uint256 quick = fh.registerVenue(payout, 2 minutes, false, "Last-Minute Escape Room");
        vm.stopBroadcast();

        console.log("chainId          ", block.chainid);
        console.log("FullHouse        ", address(fh));
        console.log("token            ", AEVUM_TUSD8);
        console.log("venue payout     ", payout);
        console.log("venue 1 (15 min) ", main);
        console.log("venue 2 (2 min)  ", quick);
        console.log("deploy block     ", block.number);
    }
}
