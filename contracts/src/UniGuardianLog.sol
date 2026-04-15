// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

/// @title  UniGuardianLog — immutable decision ledger for Uni-Guardian
/// @author OKX Onchain OS Hackathon submission
/// @notice Every autonomous IL-triggered unwind performed by the Uni-Guardian agent
///         writes one Entry per phase. Anyone can read; only the agent pre-authorized
///         by a given owner can write on the owner's behalf.
///         Deployed on X Layer (chainId 196) — zero gas, permanent proof.
contract UniGuardianLog {
    // --------------------------- Types ---------------------------

    /// @dev Phase of the unwind lifecycle. Each unwind cycle writes one entry per phase,
    ///      so judges can query `recent(8)` and see the full atomic flow.
    enum Phase {
        RISK_DETECTED,  // off-chain: IL > fee APR threshold crossed
        AUTH_SIGNED,    // EIP-7702 Type-4 authorization signed by TEE
        WITHDRAWN,      // Uniswap V3 decreaseLiquidity + collect completed
        SWAPPED,        // OKX DEX swap non-stable → USDC completed
        DEPOSITED,      // Aave V3 supply(USDC) completed
        ABORTED,        // cycle aborted (allowlist violation, slippage, etc.)
        FALLBACK        // EIP-7702 unsupported, used Multicall path instead
    }

    struct Entry {
        uint64  timestamp;       // block.timestamp when logged
        address owner;           // the LP position holder
        address agent;           // msg.sender — the TEE Agentic Wallet
        Phase   phase;
        uint256 positionTokenId; // Uniswap V3 NFT tokenId (0 if N/A)
        uint256 ilBps;           // projected impermanent loss, basis points
        uint256 feeAprBps;       // projected fee APR, basis points
        uint256 amountUsd;       // USD notional touched (6 decimals), 0 if N/A
        bytes32 txRef;           // the inner / companion tx hash (audit trail)
        string  reason;          // ≤200 chars, e.g. "IL=320bps > feeAPR=110bps, horizon=24h"
    }

    // --------------------------- Storage -------------------------

    Entry[] private _entries;
    mapping(address => uint256[]) private _ownerIndex;
    /// @notice owner -> authorized agent wallet (only one at a time)
    mapping(address => address) public authorizedAgent;

    // --------------------------- Events --------------------------

    event AgentAuthorized(address indexed owner, address indexed agent);
    event AgentRevoked(address indexed owner, address indexed previousAgent);
    event Logged(
        uint256 indexed id,
        address indexed owner,
        address indexed agent,
        Phase   phase
    );

    // --------------------------- Errors --------------------------

    error NotAuthorized();
    error ReasonTooLong();
    error NoAgent();

    // --------------------------- Modifiers -----------------------

    modifier onlyAuthorized(address owner) {
        if (msg.sender != authorizedAgent[owner] && msg.sender != owner) {
            revert NotAuthorized();
        }
        _;
    }

    // --------------------------- Agent management ----------------

    function authorizeAgent(address agent) external {
        authorizedAgent[msg.sender] = agent;
        emit AgentAuthorized(msg.sender, agent);
    }

    function revokeAgent() external {
        address prev = authorizedAgent[msg.sender];
        if (prev == address(0)) revert NoAgent();
        delete authorizedAgent[msg.sender];
        emit AgentRevoked(msg.sender, prev);
    }

    // --------------------------- Log write -----------------------

    /// @notice Append one decision entry. Only the owner or their authorized agent may call.
    function logDecision(
        address owner,
        Phase   phase,
        uint256 positionTokenId,
        uint256 ilBps,
        uint256 feeAprBps,
        uint256 amountUsd,
        bytes32 txRef,
        string calldata reason
    ) external onlyAuthorized(owner) returns (uint256 id) {
        if (bytes(reason).length > 200) revert ReasonTooLong();

        _entries.push(
            Entry({
                timestamp:       uint64(block.timestamp),
                owner:           owner,
                agent:           msg.sender,
                phase:           phase,
                positionTokenId: positionTokenId,
                ilBps:           ilBps,
                feeAprBps:       feeAprBps,
                amountUsd:       amountUsd,
                txRef:           txRef,
                reason:          reason
            })
        );
        id = _entries.length - 1;
        _ownerIndex[owner].push(id);
        emit Logged(id, owner, msg.sender, phase);
    }

    // --------------------------- Views ---------------------------

    function entryCount() external view returns (uint256) {
        return _entries.length;
    }

    function entry(uint256 id) external view returns (Entry memory) {
        return _entries[id];
    }

    function entriesFor(address owner) external view returns (uint256[] memory) {
        return _ownerIndex[owner];
    }

    /// @notice Return the most recent `n` entries (newest first).
    function recent(uint256 n) external view returns (Entry[] memory out) {
        uint256 total = _entries.length;
        uint256 take = n > total ? total : n;
        out = new Entry[](take);
        for (uint256 i = 0; i < take; i++) {
            out[i] = _entries[total - 1 - i];
        }
    }
}
