using Ignis.Backend.DTOs;
using Ignis.Backend.Models.Enums;

namespace Ignis.Backend.Simulation;

/// <summary>
/// Multi-ranger readings -> occupancy grid (issue #69). Frame (same as drones/sim/decks.py and telemetry):
/// yaw in degrees, 0 = +x, counter-clockwise; front = yaw, left = yaw + 90, back = yaw + 180, right = yaw - 90.
/// A reading equal to <see cref="MaxRange"/> means "nothing in range".
/// </summary>
public static class RangerMapper
{
    /// <summary>VL53L1x out of range value (drones/sim/decks.py RANGER_MAX).</summary>
    public const double MaxRange = 4.0;

    private const double MarchStep = 0.02; // m

    /// <summary>Put the four horizontal beams of one reading into the grid. Returns false when the drone is not airborne.</summary>
    public static bool Integrate(OccupancyGrid grid, DronePose pose, RangerDto ranger, double maxRange = MaxRange)
    {
        if (!pose.Airborne) return false;
        var (cx, cy) = grid.CellOf(pose.X, pose.Y);
        grid.Set(cx, cy, Occupancy.Free); // the drone is flying here, so this cell is free
        Beam(grid, pose, 0, ranger.Front, maxRange);
        Beam(grid, pose, 90, ranger.Left, maxRange);
        Beam(grid, pose, 180, ranger.Back, maxRange);
        Beam(grid, pose, -90, ranger.Right, maxRange);
        return true;
    }

    private static void Beam(OccupancyGrid grid, DronePose pose, double offsetDeg, double range, double maxRange)
        => grid.IntegrateBeam(pose.X, pose.Y, (pose.Yaw + offsetDeg) * Math.PI / 180.0, range, maxRange);

    /// <summary>
    /// Simulated Multi-ranger on the simulated building (for the in-process mock drones and tests), like decks.py:
    /// walls, windows and outside block a beam; floor, doors and exits do not. Up = distance to a 3 m ceiling.
    /// </summary>
    public static RangerDto Simulate(World world, double x, double y, double z, double yawDeg, double maxRange = MaxRange)
        => new(
            Front: Range(world, x, y, yawDeg, maxRange),
            Back: Range(world, x, y, yawDeg + 180, maxRange),
            Left: Range(world, x, y, yawDeg + 90, maxRange),
            Right: Range(world, x, y, yawDeg - 90, maxRange),
            Up: Math.Clamp(3.0 - z, 0, maxRange));

    /// <summary>Distance along a direction to the first blocking cell, capped at maxRange.</summary>
    public static double Range(World world, double x, double y, double angleDeg, double maxRange = MaxRange)
    {
        var a = angleDeg * Math.PI / 180.0;
        double dx = Math.Cos(a), dy = Math.Sin(a);
        if (Blocks(world, x, y)) return 0;
        for (var t = MarchStep; t < maxRange; t += MarchStep)
        {
            if (!Blocks(world, x + dx * t, y + dy * t)) continue;
            // refine the hit between the last free sample and this one (so the wall cell is found exactly)
            double lo = t - MarchStep, hi = t;
            for (var i = 0; i < 12; i++)
            {
                var mid = (lo + hi) / 2;
                if (Blocks(world, x + dx * mid, y + dy * mid)) hi = mid; else lo = mid;
            }
            return Math.Round(hi, 3);
        }
        return maxRange;
    }

    private static bool Blocks(World world, double x, double y)
    {
        var (cx, cy) = world.CellOf(x, y);
        // World already turned Outside into Wall
        return !world.InBounds(cx, cy) || world.CellAt(cx, cy) is CellType.Wall or CellType.Window;
    }
}
