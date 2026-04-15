// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {Test} from "forge-std/Test.sol";
import {LiquidityUnwindDelegate} from "../src/LiquidityUnwindDelegate.sol";

contract Echo {
    uint256 public last;
    function set(uint256 v) external payable { last = v; }
    function boom() external pure { revert("nope"); }
}

contract LiquidityUnwindDelegateTest is Test {
    LiquidityUnwindDelegate delegate;
    Echo allowed;
    Echo notAllowed;

    function setUp() public {
        allowed = new Echo();
        notAllowed = new Echo();
        address[] memory targets = new address[](1);
        targets[0] = address(allowed);
        delegate = new LiquidityUnwindDelegate(targets);
    }

    function test_allowlistConstructed() public {
        assertTrue(delegate.isAllowed(address(allowed)));
        assertFalse(delegate.isAllowed(address(notAllowed)));
        assertEq(delegate.allowedCount(), 1);
    }

    function test_executeBatchHappyPath() public {
        LiquidityUnwindDelegate.Call[] memory calls = new LiquidityUnwindDelegate.Call[](1);
        calls[0] = LiquidityUnwindDelegate.Call({
            to: address(allowed),
            value: 0,
            data: abi.encodeWithSelector(Echo.set.selector, uint256(42))
        });
        delegate.executeBatch(calls);
        assertEq(allowed.last(), 42);
    }

    function test_rejectsDisallowedTarget() public {
        LiquidityUnwindDelegate.Call[] memory calls = new LiquidityUnwindDelegate.Call[](1);
        calls[0] = LiquidityUnwindDelegate.Call({
            to: address(notAllowed),
            value: 0,
            data: abi.encodeWithSelector(Echo.set.selector, uint256(1))
        });
        vm.expectRevert(
            abi.encodeWithSelector(
                LiquidityUnwindDelegate.TargetNotAllowed.selector,
                address(notAllowed)
            )
        );
        delegate.executeBatch(calls);
    }

    function test_revertsOnInnerFailure() public {
        LiquidityUnwindDelegate.Call[] memory calls = new LiquidityUnwindDelegate.Call[](1);
        calls[0] = LiquidityUnwindDelegate.Call({
            to: address(allowed),
            value: 0,
            data: abi.encodeWithSelector(Echo.boom.selector)
        });
        vm.expectRevert();
        delegate.executeBatch(calls);
    }

    function test_rejectsEmptyAllowlist() public {
        address[] memory empty = new address[](0);
        vm.expectRevert(LiquidityUnwindDelegate.EmptyAllowlist.selector);
        new LiquidityUnwindDelegate(empty);
    }

    function test_previewValue() public view {
        LiquidityUnwindDelegate.Call[] memory calls = new LiquidityUnwindDelegate.Call[](2);
        calls[0] = LiquidityUnwindDelegate.Call({to: address(allowed), value: 1 ether, data: ""});
        calls[1] = LiquidityUnwindDelegate.Call({to: address(allowed), value: 2 ether, data: ""});
        assertEq(delegate.previewValue(calls), 3 ether);
    }
}
