using Ignis.Backend.Models.Enums;

namespace Ignis.Backend.Simulation;

/// <summary>Tuning knobs for fire / smoke / heat. Defaults are tuned for a 0.5 m grid.</summary>
public record HazardOptions
{
    /// <summary>Fire spreads to neighbouring cells every N seconds ("every N seconds").</summary>
    public double FireIntervalSeconds { get; init; } = 3.0;
    /// <summary>Chance per burning neighbour per step that a free floor cell catches fire.</summary>
    public double FireSpreadChance { get; init; } = 0.5;
    /// <summary>Multiplier on the spread chance when the target cell is a door (doors slow fire).</summary>
    public double DoorFireFactor { get; init; } = 0.25;
    /// <summary>Intensity of a newly ignited cell.</summary>
    public double FireStartIntensity { get; init; } = 0.3;
    /// <summary>Burning cells grow by this much per fire step, up to 1.</summary>
    public double FireGrowth { get; init; } = 0.1;
    /// <summary>Cells at or above this intensity can ignite their neighbours.</summary>
    public double FireSpreadThreshold { get; init; } = 0.3;

    /// <summary>Smoke diffuses much faster than fire (every second) and thins out while it spreads.</summary>
    public double SmokeIntervalSeconds { get; init; } = 1.0;
    /// <summary>Fraction of the difference with the neighbour average that is exchanged per step.</summary>
    public double SmokeDiffusion { get; init; } = 0.5;
    /// <summary>Smoke produced per second per unit fire intensity.</summary>
    public double SmokeProduction { get; init; } = 0.15;
    public double SmokeMinIntensity { get; init; } = 0.02;

    /// <summary>Heat reaches this many cells (manhattan) around a fire and fades linearly.</summary>
    public int HeatRadius { get; init; } = 3;
}

/// <summary>
/// Fire / smoke / heat dynamics on a <see cref="World"/>. Pure and deterministic: all randomness comes from
/// the seeded RNG and cells are always visited in row-major order, so the same seed gives the same result.
/// </summary>
public class HazardSimulation
{
    private static readonly (int Dx, int Dy)[] Neighbours = { (0, -1), (1, 0), (0, 1), (-1, 0) };

    private readonly World _world;
    private readonly HazardOptions _opt;
    private readonly int _seed;
    private Random _rng;
    private const double Eps = 1e-9; // float drift when dt is not a multiple of the interval
    private double _fireAcc;
    private double _smokeAcc;

    public HazardSimulation(World world, int seed, HazardOptions? options = null)
    {
        _world = world;
        _opt = options ?? new HazardOptions();
        _seed = seed;
        _rng = new Random(seed);
    }

    /// <summary>Back to the start state of this seed (RNG and timers). Hazards on the world are cleared by the caller.</summary>
    public void Reset()
    {
        _rng = new Random(_seed);
        _fireAcc = 0;
        _smokeAcc = 0;
    }

    private bool SmokeDue => _smokeAcc >= _opt.SmokeIntervalSeconds - Eps;
    private bool FireDue => _fireAcc >= _opt.FireIntervalSeconds - Eps;

    /// <summary>Advance the simulation by dt seconds (fixed internal steps, so dt granularity does not matter).</summary>
    public void Advance(double dtSeconds)
    {
        _fireAcc += dtSeconds;
        _smokeAcc += dtSeconds;

        // Smoke steps (fast) and fire steps (slow) interleave in time order; smoke is the faster clock.
        while (SmokeDue || FireDue)
        {
            var nextSmoke = _opt.SmokeIntervalSeconds - _smokeAcc; // <= 0 when due
            var nextFire = _opt.FireIntervalSeconds - _fireAcc;
            if (SmokeDue && (!FireDue || nextSmoke <= nextFire + Eps))
            {
                _smokeAcc -= _opt.SmokeIntervalSeconds;
                StepSmoke();
            }
            else
            {
                _fireAcc -= _opt.FireIntervalSeconds;
                StepFire();
            }
            UpdateHeat();
        }
    }

    // --- Fire --------------------------------------------------------------

    private bool FireCanEnter(int cx, int cy)
        => _world.InBounds(cx, cy) && _world.CellAt(cx, cy) is CellType.Floor or CellType.Door or CellType.Exit;

    private void StepFire()
    {
        var w = _world;
        var burning = w.Hazards(HazardType.Fire).ToList(); // row-major, snapshot before changes
        var ignite = new HashSet<int>();

        foreach (var (cx, cy, intensity) in burning)
        {
            if (intensity < _opt.FireSpreadThreshold) continue;
            foreach (var (dx, dy) in Neighbours)
            {
                int nx = cx + dx, ny = cy + dy;
                if (!FireCanEnter(nx, ny) || w.HasHazard(HazardType.Fire, nx, ny)) continue;

                var chance = _opt.FireSpreadChance * (w.CellAt(nx, ny) == CellType.Door ? _opt.DoorFireFactor : 1.0);
                // Always draw, so the RNG sequence does not depend on the chance value
                if (_rng.NextDouble() < chance) ignite.Add(w.Index(nx, ny));
            }
        }

        foreach (var (cx, cy, intensity) in burning)
            w.SetIntensity(HazardType.Fire, cx, cy, intensity + _opt.FireGrowth);

        foreach (var idx in ignite.OrderBy(i => i))
            w.SetIntensity(HazardType.Fire, idx % w.Width, idx / w.Width, _opt.FireStartIntensity);
    }

    // --- Smoke -------------------------------------------------------------

    private bool SmokeCanEnter(int cx, int cy)
        => _world.InBounds(cx, cy) && _world.CellAt(cx, cy) is CellType.Floor or CellType.Door or CellType.Exit;

    private void StepSmoke()
    {
        var w = _world;

        // 1. fire produces smoke
        foreach (var (cx, cy, fire) in w.Hazards(HazardType.Fire).ToList())
            w.AddIntensity(HazardType.Smoke, cx, cy, fire * _opt.SmokeProduction * _opt.SmokeIntervalSeconds);

        // 2. diffusion towards the neighbour average (reads the old grid, writes a new one)
        var next = new double[w.Width * w.Height];
        for (var cy = 0; cy < w.Height; cy++)
        {
            for (var cx = 0; cx < w.Width; cx++)
            {
                if (!SmokeCanEnter(cx, cy)) continue;
                var self = w.GetIntensity(HazardType.Smoke, cx, cy);
                double sum = 0;
                var n = 0;
                foreach (var (dx, dy) in Neighbours)
                {
                    int nx = cx + dx, ny = cy + dy;
                    if (!SmokeCanEnter(nx, ny)) continue;
                    sum += w.GetIntensity(HazardType.Smoke, nx, ny);
                    n++;
                }
                var value = n == 0 ? self : self + _opt.SmokeDiffusion * (sum / n - self);
                next[w.Index(cx, cy)] = value < _opt.SmokeMinIntensity ? 0 : value;
            }
        }

        for (var cy = 0; cy < w.Height; cy++)
            for (var cx = 0; cx < w.Width; cx++)
                if (SmokeCanEnter(cx, cy)) w.SetIntensity(HazardType.Smoke, cx, cy, next[w.Index(cx, cy)]);
    }

    // --- Heat --------------------------------------------------------------

    /// <summary>Heat is derived from the fires (recomputed, not accumulated): strongest at the fire, fading with distance.</summary>
    private void UpdateHeat()
    {
        var w = _world;
        var r = _opt.HeatRadius;
        var heat = new double[w.Width * w.Height];

        foreach (var (fx, fy, fire) in w.Hazards(HazardType.Fire))
        {
            for (var dy = -r; dy <= r; dy++)
            {
                for (var dx = -r; dx <= r; dx++)
                {
                    var d = Math.Abs(dx) + Math.Abs(dy);
                    if (d > r) continue;
                    int cx = fx + dx, cy = fy + dy;
                    if (!w.IsOpen(cx, cy)) continue;
                    var value = fire * (1.0 - (double)d / (r + 1));
                    var i = w.Index(cx, cy);
                    if (value > heat[i]) heat[i] = value;
                }
            }
        }

        for (var cy = 0; cy < w.Height; cy++)
            for (var cx = 0; cx < w.Width; cx++)
                if (w.IsOpen(cx, cy)) w.SetIntensity(HazardType.Heat, cx, cy, heat[w.Index(cx, cy)]);
    }
}
