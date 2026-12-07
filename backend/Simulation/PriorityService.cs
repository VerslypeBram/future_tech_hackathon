using Ignis.Backend.Models.Entities;
using Ignis.Backend.Models.Enums;

namespace Ignis.Backend.Simulation;

public record PriorityOptions
{
    /// <summary>Weight of hazard proximity vs. time trapped (they add up to a score of 0..1).</summary>
    public double ProximityWeight { get; init; } = 0.6;
    public double TimeWeight { get; init; } = 0.4;
    /// <summary>A fire this many meters away counts for 1/e of full proximity.</summary>
    public double ProximityScaleMeters { get; init; } = 4.0;
    /// <summary>Trapped for this long = full time score.</summary>
    public double FullTimeSeconds { get; init; } = 120.0;
}

/// <summary>
/// Ranks the persons the firefighters know about. Pure logic.
/// Only discovered + trapped persons are ranked (1 = most urgent); everyone else gets 0.
/// Score = proximity to the known fire (plus heat/smoke/gas on their own cell) and time trapped.
/// Only hazards the firefighters have discovered count, so the list reflects what they actually know.
/// </summary>
public class PriorityService
{
    private readonly PriorityOptions _opt;

    public PriorityService(PriorityOptions? options = null) => _opt = options ?? new PriorityOptions();

    /// <summary>Advance the "time trapped" clocks by dt seconds and recompute all priorities.</summary>
    public void Update(World world, double dtSeconds)
    {
        foreach (var p in world.Persons)
            if (p.Status == PersonStatus.Trapped) p.TrappedSeconds += dtSeconds;

        var ranked = Ranked(world);
        foreach (var p in world.Persons) p.Priority = 0;
        for (var i = 0; i < ranked.Count; i++) ranked[i].Priority = i + 1;
    }

    /// <summary>Discovered, trapped persons, most urgent first (ties: by id, so it is deterministic).</summary>
    public IReadOnlyList<Person> Ranked(World world)
        => world.Persons
            .Where(p => p.Discovered && p.Status == PersonStatus.Trapped)
            .Select(p => (Person: p, Score: Score(world, p)))
            .OrderByDescending(x => x.Score)
            .ThenBy(x => x.Person.Id, StringComparer.Ordinal)
            .Select(x => x.Person)
            .ToList();

    /// <summary>Urgency score, 0 (calm) .. about 1 (in the flames for a long time).</summary>
    public double Score(World world, Person person)
    {
        var proximity = Proximity(world, person);
        var time = Math.Clamp(person.TrappedSeconds / _opt.FullTimeSeconds, 0, 1);
        return _opt.ProximityWeight * proximity + _opt.TimeWeight * time;
    }

    private double Proximity(World world, Person person)
    {
        var (pcx, pcy) = world.CellOf(person.X, person.Y);

        // nearest discovered fire (floor-plane distance in meters, weighted by the fire's intensity)
        var best = 0.0;
        foreach (var (cx, cy, intensity) in world.Hazards(HazardType.Fire))
        {
            if (!world.IsDiscovered(HazardType.Fire, cx, cy)) continue;
            var (fx, fy) = world.CellCenter(cx, cy);
            var d = Math.Sqrt((fx - person.X) * (fx - person.X) + (fy - person.Y) * (fy - person.Y));
            best = Math.Max(best, intensity * Math.Exp(-d / _opt.ProximityScaleMeters));
        }

        // what is on the person's own cell, when the firefighters know about it
        double Local(HazardType t, double weight)
            => world.IsDiscovered(t, pcx, pcy) ? world.GetIntensity(t, pcx, pcy) * weight : 0;

        best = Math.Max(best, Math.Max(Local(HazardType.Heat, 0.8), Math.Max(Local(HazardType.Smoke, 0.5), Local(HazardType.Gas, 0.7))));
        return Math.Clamp(best, 0, 1);
    }
}
