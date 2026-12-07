using Ignis.Backend.DTOs;
using Ignis.Backend.Models.Enums;
using Ignis.Backend.Simulation;
using Xunit;

namespace Ignis.Backend.Tests;

public class PathSmootherTests
{
    private static World Grid(double cellSize, params string[] rows)
    {
        var cells = new List<int>();
        foreach (var row in rows)
            foreach (var ch in row)
                cells.Add(ch switch { '#' => 1, 'D' => 2, 'W' => 3, 'E' => 4, _ => 0 });
        return new World(new MapDto(rows[0].Length, rows.Length, cellSize, cells.ToArray(),
            new List<RoomDto>(), new List<int[]>(), new List<DockDto>()));
    }

    private static double Free(int cx, int cy) => 1.0;

    private static IReadOnlyList<(double X, double Y)> Route(World w, (int, int) start, (int, int) goal, Func<int, int, double>? cost = null)
    {
        cost ??= Free;
        var path = Router.FindPath(w, start, new[] { goal }, cost)!;
        return PathSmoother.Smooth(w, path, cost);
    }

    [Fact]
    public void Open_floor_collapses_to_start_and_goal_in_meters()
    {
        var w = Grid(0.5,
            "..........",
            "..........",
            "..........",
            "..........");

        var wp = Route(w, (0, 0), (9, 3));

        Assert.Equal(2, wp.Count);
        Assert.Equal((0.25, 0.25), wp[0]);
        Assert.Equal((4.75, 1.75), wp[1]); // (9+0.5)*0.5, (3+0.5)*0.5
    }

    [Fact]
    public void Corners_are_kept_and_no_segment_crosses_a_wall()
    {
        var w = Grid(1.0,
            "......#....",
            "......#....",
            "......#....",
            "...........");

        var wp = Route(w, (0, 0), (10, 0));

        Assert.True(wp.Count >= 3, "the path has to turn around the wall");
        Assert.Equal((0.5, 0.5), wp[0]);
        Assert.Equal((10.5, 0.5), wp[^1]);

        // every segment is walkable along its whole length
        for (var i = 1; i < wp.Count; i++)
        {
            for (var t = 0.0; t <= 1.0; t += 0.01)
            {
                var x = wp[i - 1].X + (wp[i].X - wp[i - 1].X) * t;
                var y = wp[i - 1].Y + (wp[i].Y - wp[i - 1].Y) * t;
                var (cx, cy) = w.CellOf(x, y);
                Assert.True(w.IsWalkable(cx, cy), $"segment {i} enters a wall at ({x:0.00},{y:0.00})");
            }
        }
    }

    [Fact]
    public void Smoothing_does_not_cut_through_expensive_cells_the_route_avoided()
    {
        var w = Grid(1.0,
            ".........",
            ".........",
            ".........");
        double Smoke(int cx, int cy) => cy == 1 && cx is >= 3 and <= 5 ? 15.0 : 1.0;

        var wp = Route(w, (0, 1), (8, 1), Smoke);

        // sample all segments: none may touch the smoke block
        for (var i = 1; i < wp.Count; i++)
            for (var t = 0.0; t <= 1.0; t += 0.01)
            {
                var (cx, cy) = w.CellOf(wp[i - 1].X + (wp[i].X - wp[i - 1].X) * t, wp[i - 1].Y + (wp[i].Y - wp[i - 1].Y) * t);
                Assert.False(cy == 1 && cx is >= 3 and <= 5);
            }
    }

    [Fact]
    public void A_narrow_diagonal_gap_between_two_wall_corners_is_not_squeezed_through()
    {
        var w = Grid(1.0,
            "..#..",
            "..#..",
            ".....",
            "#...#");

        var path = Router.FindPath(w, (1, 0), new[] { (3, 0) }, Free)!;
        var wp = PathSmoother.Smooth(w, path, Free);

        Assert.True(wp.Count >= 3); // it has to go around the wall, via the bottom rows
    }

    [Fact]
    public void Single_cell_path_gives_one_waypoint()
    {
        var w = Grid(1.0, "...");
        var path = Router.FindPath(w, (1, 0), new[] { (1, 0) }, Free)!;

        var wp = PathSmoother.Smooth(w, path, Free);

        Assert.Single(wp);
        Assert.Equal((1.5, 0.5), wp[0]);
    }

    [Fact]
    public void Smoothed_route_is_never_longer_than_the_cell_path()
    {
        var w = Grid(1.0,
            "..........",
            "..........",
            ".....#....",
            "..........");
        var path = Router.FindPath(w, (0, 0), new[] { (9, 3) }, Free)!;
        var wp = PathSmoother.Smooth(w, path, Free);

        double Length(IReadOnlyList<(double X, double Y)> pts)
        {
            double sum = 0;
            for (var i = 1; i < pts.Count; i++)
                sum += Math.Sqrt(Math.Pow(pts[i].X - pts[i - 1].X, 2) + Math.Pow(pts[i].Y - pts[i - 1].Y, 2));
            return sum;
        }

        var cellPath = path.Cells.Select(c => w.CellCenter(c.Cx, c.Cy)).ToList();
        Assert.True(Length(wp) <= Length(cellPath) + 1e-9);
        Assert.True(wp.Count < path.Cells.Count);
    }
}
