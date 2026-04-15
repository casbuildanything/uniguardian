// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

/// @title  LiquidityUnwindDelegate — EIP-7702 target + Multicall fallback
/// @notice When the user's EOA authorizes this contract via an EIP-7702 Type-4 tx,
///         `executeBatch` runs with `msg.sender == address(this) == EOA` (self-call).
///         On chains without 7702 support yet, the same contract can be called
///         directly as a plain Multicall — the agent detects at boot and picks the
///         path. This is the on-chain half of Uni-Guardian's "intent firewall":
///         every target must be in the allowlist initialized at deploy.
///
/// @dev    Allowlist is *immutable* post-construction — the protection cannot be
///         weakened at runtime. If a future Uniswap/Aave/Router version needs a
///         new target, redeploy the delegate and re-authorize (one MCP command).
contract LiquidityUnwindDelegate {
    struct Call {
        address to;
        uint256 value;
        bytes data;
    }

    /// @notice Immutable targets set at deploy. {UniswapV3 NPM, Aave V3 Pool, OKX Router, UniGuardianLog}.
    mapping(address => bool) private _allowed;
    address[] public allowedTargets;

    error CallFailed(uint256 index, bytes reason);
    error TargetNotAllowed(address to);
    error EmptyAllowlist();

    event BatchExecuted(address indexed caller, uint256 count, uint256 totalValue);
    event TargetAllowed(address indexed target);

    /// @param initialTargets the four canonical targets — see factory deploy script
    constructor(address[] memory initialTargets) {
        if (initialTargets.length == 0) revert EmptyAllowlist();
        for (uint256 i; i < initialTargets.length; ++i) {
            address t = initialTargets[i];
            if (t == address(0)) continue;
            if (!_allowed[t]) {
                _allowed[t] = true;
                allowedTargets.push(t);
                emit TargetAllowed(t);
            }
        }
    }

    /// @notice Execute an array of calls atomically. Reverts on any inner failure.
    /// @dev    In EIP-7702 mode: `msg.sender == address(this) == user's EOA` (self-call).
    ///         In Multicall mode: any caller invokes, and funds must already sit on this contract.
    ///         Both paths share the allowlist check.
    function executeBatch(Call[] calldata calls) external payable {
        uint256 totalValue;
        for (uint256 i; i < calls.length; ++i) {
            address to = calls[i].to;
            if (!_allowed[to]) revert TargetNotAllowed(to);
            totalValue += calls[i].value;
            (bool ok, bytes memory r) = to.call{value: calls[i].value}(calls[i].data);
            if (!ok) revert CallFailed(i, r);
        }
        emit BatchExecuted(msg.sender, calls.length, totalValue);
    }

    /// @notice View helper — true if `target` is in the allowlist.
    function isAllowed(address target) external view returns (bool) {
        return _allowed[target];
    }

    function allowedCount() external view returns (uint256) {
        return allowedTargets.length;
    }

    /// @notice View helper — preview total value needed for a batch.
    function previewValue(Call[] calldata calls) external pure returns (uint256 total) {
        for (uint256 i; i < calls.length; ++i) {
            total += calls[i].value;
        }
    }

    receive() external payable {}
}
