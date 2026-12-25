// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

/// @title PricingLib
/// @notice Ticket price as a pure function of how much has sold and how close the event is.
/// @dev Mirrored with BigInt in shared/pricing.js. Both implementations are checked against
///      contracts/test/vectors/pricing-vectors.json, so change all three together.
///
///      multiplier = 1 - DEMAND_SWING
///                   + 2 * DEMAND_SWING * sold / supply
///                   + URGENCY_MAX * (URGENCY_WINDOW - timeLeft) / URGENCY_WINDOW   (only inside the window)
///      price      = clamp(base * multiplier, floor, cap)
///
///      Each division truncates. The base price is therefore the price at half sold, outside the
///      urgency window.
library PricingLib {
    uint256 internal constant WAD = 1e18;
    /// @dev Selling from empty to full moves the price from -30% to +30% of base.
    uint256 internal constant DEMAND_SWING = 3e17;
    /// @dev The last 30 days add up to a further +20% of base.
    uint256 internal constant URGENCY_MAX = 2e17;
    uint256 internal constant URGENCY_WINDOW = 30 days;

    /// @param supply Must be non-zero and at least `sold`.
    /// @param timeLeft Seconds until the event starts; zero once it has started.
    function price(uint256 base, uint256 floor, uint256 cap, uint256 sold, uint256 supply, uint256 timeLeft)
        internal
        pure
        returns (uint256 result)
    {
        uint256 multiplier = WAD - DEMAND_SWING + (2 * DEMAND_SWING * sold) / supply;
        if (timeLeft < URGENCY_WINDOW) {
            multiplier += (URGENCY_MAX * (URGENCY_WINDOW - timeLeft)) / URGENCY_WINDOW;
        }
        result = (base * multiplier) / WAD;
        if (result < floor) result = floor;
        if (result > cap) result = cap;
    }
}
