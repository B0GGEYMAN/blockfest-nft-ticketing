// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {Script, console2} from "forge-std/Script.sol";
import {BlockFestTickets} from "../src/BlockFestTickets.sol";

/// @notice Deploys BlockFestTickets. The signer comes from the forge command line (--account or
///         --private-key), so no private key is read from the environment here.
contract Deploy is Script {
    function run() external returns (BlockFestTickets tickets) {
        address admin = vm.envAddress("ADMIN_ADDRESS");
        // Treated as optional, and an empty value in .env counts as unset.
        string memory organiser = vm.envOr("INITIAL_ORGANISER", string(""));
        address initialOrganiser = bytes(organiser).length == 0 ? address(0) : vm.parseAddress(organiser);

        vm.startBroadcast();
        tickets = new BlockFestTickets(admin, initialOrganiser);
        vm.stopBroadcast();

        console2.log("BlockFestTickets:", address(tickets));
        console2.log("Admin:", admin);
        console2.log("Initial organiser:", initialOrganiser);
    }
}
