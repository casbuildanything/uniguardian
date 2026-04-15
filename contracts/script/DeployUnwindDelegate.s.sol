// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {Script, console2} from "forge-std/Script.sol";
import {LiquidityUnwindDelegate} from "../src/LiquidityUnwindDelegate.sol";

/// @notice Deploy LiquidityUnwindDelegate on the LP chain (default: Arbitrum 42161).
///   forge script contracts/script/DeployUnwindDelegate.s.sol \
///     --rpc-url $ARBITRUM_RPC_URL --private-key $DEPLOYER_PRIVATE_KEY --broadcast
///
/// Allowlist is constructed from env:
///   UNISWAP_V3_NPM_ADDRESS
///   AAVE_V3_POOL_ADDRESS
///   OKX_ROUTER_ADDRESS
///   UNI_GUARDIAN_LOG_ADDRESS (the X Layer address; included as a cross-chain marker;
///     the delegate never actually calls it from Arbitrum — this is documentation +
///     future-proofing for a cross-chain relayer call)
contract DeployUnwindDelegate is Script {
    function run() external {
        address npm = vm.envAddress("UNISWAP_V3_NPM_ADDRESS");
        address aave = vm.envAddress("AAVE_V3_POOL_ADDRESS");
        address okx = vm.envAddress("OKX_ROUTER_ADDRESS");

        // The log address is optional in the allowlist — only included if set.
        address log = vm.envOr("UNI_GUARDIAN_LOG_ADDRESS", address(0));

        uint256 n = log == address(0) ? 3 : 4;
        address[] memory targets = new address[](n);
        targets[0] = npm;
        targets[1] = aave;
        targets[2] = okx;
        if (log != address(0)) targets[3] = log;

        vm.startBroadcast();
        LiquidityUnwindDelegate delegate = new LiquidityUnwindDelegate(targets);
        vm.stopBroadcast();

        console2.log("LiquidityUnwindDelegate deployed at:", address(delegate));
        console2.log("Network chainId:", block.chainid);
        console2.log("Allowlist size:", n);
        console2.log("  [0] Uniswap V3 NPM:", npm);
        console2.log("  [1] Aave V3 Pool:  ", aave);
        console2.log("  [2] OKX Router:    ", okx);
        if (log != address(0)) console2.log("  [3] UniGuardianLog:", log);
        console2.log("Paste this into .env -> UNWIND_DELEGATE_ADDRESS");
    }
}
