namespace Ignis.Backend.Simulation;

/// <summary>
/// Simulated Multi-ranger for the mapping phase: four cones (front, left, back, right relative to the drone's yaw).
/// Every cone is a few rays; each ray marks the cells it passes and the wall it hits as known. Walls stop the rays,
/// so nothing behind a wall gets mapped. Pure logic: call <see cref="Scan"/> each tick during MAPPING.
/// </summary>
public class MappingScanner
{
    private static readonly double[] Directions = { 0, 90, 180, 270 }; // front, left, back, right

    public MappingScanner(double rangeMeters = 4.0, double coneHalfAngleDegrees = 15.0, int raysPerCone = 5)
    {
        RangeMeters = rangeMeters;
        ConeHalfAngleDegrees = coneHalfAngleDegrees;
        RaysPerCone = Math.Max(1, raysPerCone);
    }

    public double RangeMeters { get; }
    public double ConeHalfAngleDegrees { get; }
    public int RaysPerCone { get; }

    /// <summary>Scan with every airborne drone. Returns how many cells were new.</summary>
    public int Scan(World world, IEnumerable<DronePose> drones)
    {
        var added = 0;
        foreach (var drone in drones)
        {
            if (!drone.Airborne) continue;

            foreach (var dir in Directions)
            {
                for (var i = 0; i < RaysPerCone; i++)
                {
                    var offset = RaysPerCone == 1
                        ? 0
                        : -ConeHalfAngleDegrees + i * (2 * ConeHalfAngleDegrees / (RaysPerCone - 1));
                    var angle = (drone.Yaw + dir + offset) * Math.PI / 180.0;
                    world.CastRay(drone.X, drone.Y, angle, RangeMeters, (cx, cy) =>
                    {
                        if (world.MarkKnown(cx, cy)) added++;
                    });
                }
            }
        }
        return added;
    }
}
