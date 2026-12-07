using Ignis.Backend.DTOs;
using Ignis.Backend.Models.Entities;
using Ignis.Backend.Models.Enums;

namespace Ignis.Backend.Simulation;

/// <summary>A drone as the detection logic sees it. Airborne = flying (not docked/landed).</summary>
/// <summary>Yaw in degrees (0 = +x axis, counter-clockwise), as in telemetry. Ranger = latest Multi-ranger reading (null = none yet).</summary>
public record DronePose(string Id, double X, double Y, double Z, bool Airborne, double Yaw = 0, double Battery = 1.0, bool Lost = false, RangerDto? Ranger = null);

/// <summary>What became known to the firefighters during this tick.</summary>
public record DetectionResult(
    IReadOnlyList<Person> NewPersons,
    IReadOnlyList<(HazardType Type, int Cx, int Cy)> NewHazards)
{
    public static readonly DetectionResult Empty = new(Array.Empty<Person>(), Array.Empty<(HazardType, int, int)>());
    public bool IsEmpty => NewPersons.Count == 0 && NewHazards.Count == 0;
}

/// <summary>
/// Turns the simulated truth into "what the firefighters know". Pure logic, no SignalR / clock:
/// call <see cref="Detect"/> each tick with the current drone poses.
/// A person or hazard becomes discovered when an airborne drone is within sensor range (floor-plane distance)
/// AND has line of sight to it (grid raycast, walls block).
/// </summary>
public class Detection
{
    public Detection(double sensorRangeMeters = 3.0) => SensorRange = sensorRangeMeters;

    public double SensorRange { get; }

    public DetectionResult Detect(World world, IEnumerable<DronePose> drones)
    {
        var newPersons = new List<Person>();
        var newHazards = new List<(HazardType, int, int)>();

        foreach (var drone in drones)
        {
            if (!drone.Airborne) continue;

            // persons
            foreach (var person in world.Persons)
            {
                if (person.Discovered || !Sees(world, drone, person.X, person.Y)) continue;
                person.Discovered = true;
                newPersons.Add(person);
            }

            // hazards: only look at cells inside the sensor square
            var (dcx, dcy) = world.CellOf(drone.X, drone.Y);
            var r = (int)Math.Ceiling(SensorRange / world.CellSize);
            for (var cy = dcy - r; cy <= dcy + r; cy++)
            {
                for (var cx = dcx - r; cx <= dcx + r; cx++)
                {
                    if (!world.InBounds(cx, cy)) continue;
                    foreach (var type in World.HazardTypes)
                    {
                        if (!world.HasHazard(type, cx, cy) || world.IsDiscovered(type, cx, cy)) continue;
                        var (hx, hy) = world.CellCenter(cx, cy);
                        if (!Sees(world, drone, hx, hy)) continue;
                        world.MarkDiscovered(type, cx, cy);
                        newHazards.Add((type, cx, cy));
                    }
                }
            }
        }

        return newPersons.Count == 0 && newHazards.Count == 0
            ? DetectionResult.Empty
            : new DetectionResult(newPersons, newHazards);
    }

    private bool Sees(World world, DronePose drone, double x, double y)
    {
        var dx = x - drone.X;
        var dy = y - drone.Y;
        if (dx * dx + dy * dy > SensorRange * SensorRange) return false;
        return world.HasLineOfSight(drone.X, drone.Y, x, y);
    }
}
