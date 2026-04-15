// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {Script, console2} from "forge-std/Script.sol";
import {UniGuardianLog} from "../src/UniGuardianLog.sol";

/// @notice Deploy UniGuardianLog on X Layer (chainId 196).
///   forge script contracts/script/DeployUniGuardianLog.s.sol \
///     --rpc-url $XLAYER_RPC_URL --private-key $DEPLOYER_PRIVATE_KEY --broadcast
contract DeployUniGuardianLog is Script {
    function run() external {
        vm.startBroadcast();
        UniGuardianLog log = new UniGuardianLog();
        vm.stopBroadcast();

        console2.log("UniGuardianLog deployed at:", address(log));
        console2.log("Network chainId:", block.chainid);
        console2.log("Paste this into .env -> UNI_GUARDIAN_LOG_ADDRESS");
    }
}
