// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {MockUSD8} from "../../src/mocks/MockUSD8.sol";

/// @dev MockUSD8 with a USDC-style blacklist: transfers from or to a blacklisted address revert.
///      Real tUSD8 (a FiatToken) has `isBlacklisted`, so refunds must survive this.
contract BlacklistUSD8 is MockUSD8 {
    mapping(address => bool) public isBlacklisted;

    error Blacklisted(address account);

    function setBlacklisted(address account, bool flag) external {
        isBlacklisted[account] = flag;
    }

    function _update(address from, address to, uint256 value) internal override {
        if (isBlacklisted[from]) revert Blacklisted(from);
        if (isBlacklisted[to]) revert Blacklisted(to);
        super._update(from, to, value);
    }
}
