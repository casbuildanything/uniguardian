// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {Test} from "forge-std/Test.sol";
import {UniGuardianLog} from "../src/UniGuardianLog.sol";

contract UniGuardianLogTest is Test {
    UniGuardianLog ledger;
    address owner = makeAddr("owner");
    address agent = makeAddr("agent");
    address stranger = makeAddr("stranger");

    function setUp() public {
        ledger = new UniGuardianLog();
    }

    function test_authorizeAndLog() public {
        vm.prank(owner);
        ledger.authorizeAgent(agent);
        assertEq(ledger.authorizedAgent(owner), agent);

        vm.prank(agent);
        uint256 id = ledger.logDecision(
            owner,
            UniGuardianLog.Phase.RISK_DETECTED,
            12345,
            320,
            110,
            50_000_000, // $50 in 6-decimals
            bytes32(uint256(0xdeadbeef)),
            "IL=320bps > feeAPR=110bps, horizon=24h"
        );
        assertEq(id, 0);
        assertEq(ledger.entryCount(), 1);

        UniGuardianLog.Entry memory e = ledger.entry(0);
        assertEq(uint8(e.phase), uint8(UniGuardianLog.Phase.RISK_DETECTED));
        assertEq(e.ilBps, 320);
        assertEq(e.feeAprBps, 110);
    }

    function test_rejectsUnauthorized() public {
        vm.prank(stranger);
        vm.expectRevert(UniGuardianLog.NotAuthorized.selector);
        ledger.logDecision(owner, UniGuardianLog.Phase.WITHDRAWN, 0, 0, 0, 0, bytes32(0), "x");
    }

    function test_ownerMayLogDirectly() public {
        vm.prank(owner);
        ledger.logDecision(owner, UniGuardianLog.Phase.AUTH_SIGNED, 1, 0, 0, 0, bytes32(0), "self");
        assertEq(ledger.entryCount(), 1);
    }

    function test_revokeBlocksAgent() public {
        vm.prank(owner);
        ledger.authorizeAgent(agent);
        vm.prank(owner);
        ledger.revokeAgent();
        vm.prank(agent);
        vm.expectRevert(UniGuardianLog.NotAuthorized.selector);
        ledger.logDecision(owner, UniGuardianLog.Phase.WITHDRAWN, 0, 0, 0, 0, bytes32(0), "x");
    }

    function test_reasonLengthCap() public {
        vm.prank(owner);
        ledger.authorizeAgent(agent);
        string memory tooLong = new string(201);
        vm.prank(agent);
        vm.expectRevert(UniGuardianLog.ReasonTooLong.selector);
        ledger.logDecision(owner, UniGuardianLog.Phase.ABORTED, 0, 0, 0, 0, bytes32(0), tooLong);
    }

    function test_recentReturnsNewestFirst() public {
        vm.prank(owner);
        ledger.authorizeAgent(agent);

        for (uint256 i = 0; i < 3; i++) {
            vm.prank(agent);
            ledger.logDecision(
                owner,
                UniGuardianLog.Phase.RISK_DETECTED,
                i,
                0,
                0,
                0,
                bytes32(i),
                "x"
            );
        }

        UniGuardianLog.Entry[] memory out = ledger.recent(2);
        assertEq(out.length, 2);
        assertEq(out[0].positionTokenId, 2); // newest
        assertEq(out[1].positionTokenId, 1);
    }
}
