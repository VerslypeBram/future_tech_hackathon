using Ignis.Backend.DTOs;
using Ignis.Backend.Simulation;
using Xunit;

namespace Ignis.Backend.Tests;

public class RouterTests
{
    /// <summary>Build a world from rows: '#' wall, '.' floor, 'D' door, 'E' exit, 'W' window.</summary>
    private static World Grid(params string[] rows)
    {
        var cells = new List<int>();
        foreach (var row in rows)
            foreach (var ch in row)
                cells.Add(ch switch { '#' => 1, 'D' => 2, 'W' => 3, 'E' => 4, _ => 0 });
        return new World(new MapDto(rows[0].Length, rows.Length, 1.0, cells.ToArray(),
            new List<RoomDto>(), new List<int[]>(), new List<DockDto>()));
    }

    private static double Free(int cx, int cy) => 1.0;

    [Fact]
    public void Finds_a_straight_path_in_open_space()
    {
        var w = Grid(
            ".....",
            ".....",
            ".....");

        var path = Router.FindPath(w, (0, 1), new[] { (4, 1) }, Free);

        Assert.NotNull(path);
        Assert.Equal((0, 1), path!.Cells[0]);
        Assert.Equal((4, 1), path.Cells[^1]);
        Assert.Equal(5, path.Cells.Count);
        Assert.Equal(4.0, path.Cost, 6);
    }

    [Fact]
    public void Diagonal_moves_are_used_and_cost_sqrt_2()
    {
        var w = Grid(
            "....",
            "....",
            "....",
            "....");

        var path = Router.FindPath(w, (0, 0), new[] { (3, 3) }, Free)!;

        Assert.Equal(4, path.Cells.Count);
        Assert.Equal(3 * Math.Sqrt(2), path.Cost, 6);
    }

    [Fact]
    public void No_corner_cutting_around_walls()
    {
        // the only diagonal shortcut (0,0)->(1,1) squeezes between two wall corners: not allowed
        var w = Grid(
            ".#.",
            "#..",
            "...");

        var path = Router.FindPath(w, (0, 0), new[] { (2, 0) }, Free);

        Assert.Null(path); // (0,0) is sealed in: both orthogonal neighbours are walls
    }

    [Fact]
    public void Paths_go_around_walls_without_touching_corners()
    {
        var w = Grid(
            "...#.",
            "...#.",
            ".....");

        var path = Router.FindPath(w, (0, 0), new[] { (4, 0) }, Free)!;

        Assert.Equal((4, 0), path.Cells[^1]);
        // every step is between walkable cells and diagonal steps never pass a wall corner
        for (var i = 1; i < path.Cells.Count; i++)
        {
            var (ax, ay) = path.Cells[i - 1];
            var (bx, by) = path.Cells[i];
            Assert.True(w.IsWalkable(bx, by));
            if (ax != bx && ay != by)
                Assert.True(w.IsWalkable(bx, ay) && w.IsWalkable(ax, by));
        }
    }

    [Fact]
    public void Returns_null_when_blocked_or_unreachable()
    {
        var w = Grid(
            "..#..",
            "..#..",
            "..#..");

        Assert.Null(Router.FindPath(w, (0, 1), new[] { (4, 1) }, Free));
        Assert.Null(Router.FindPath(w, (0, 1), Array.Empty<(int, int)>(), Free));
    }

    [Fact]
    public void Blocked_cells_from_the_cost_function_are_avoided()
    {
        var w = Grid(
            ".....",
            ".....",
            ".....");

        // block the middle row except the ends: path must take another row
        double Cost(int cx, int cy) => cy == 1 && cx is >= 1 and <= 3 ? double.PositiveInfinity : 1.0;
        var path = Router.FindPath(w, (0, 1), new[] { (4, 1) }, Cost)!;

        Assert.All(path.Cells, c => Assert.False(c.Cy == 1 && c.Cx is >= 1 and <= 3));
    }

    [Fact]
    public void Expensive_cells_are_avoided_when_a_cheap_detour_exists()
    {
        var w = Grid(
            ".......",
            ".......",
            ".......");

        double Smoke(int cx, int cy) => cy == 1 && cx is >= 2 and <= 4 ? 10.0 : 1.0;
        var path = Router.FindPath(w, (0, 1), new[] { (6, 1) }, Smoke)!;

        Assert.DoesNotContain(path.Cells, c => c.Cy == 1 && c.Cx is >= 2 and <= 4);
    }

    [Fact]
    public void Picks_the_cheapest_of_several_goals()
    {
        var w = Grid(
            ".........",
            ".........",
            ".........");

        var path = Router.FindPath(w, (4, 1), new[] { (0, 1), (6, 1) }, Free)!;

        Assert.Equal((6, 1), path.Goal); // 2 steps instead of 4
        Assert.Equal(2.0, path.Cost, 6);
    }

    [Fact]
    public void The_cheapest_goal_wins_on_cost_not_only_distance()
    {
        var w = Grid(
            ".........",
            ".........",
            ".........");

        // the near exit (6,1) is behind heavy smoke, the far one (0,1) is clear
        double Cost(int cx, int cy) => cx >= 5 ? 20.0 : 1.0;
        var path = Router.FindPath(w, (4, 1), new[] { (0, 1), (6, 1) }, Cost)!;

        Assert.Equal((0, 1), path.Goal);
    }

    [Fact]
    public void Start_on_a_goal_gives_a_one_cell_path_and_start_may_be_in_a_blocked_cell()
    {
        var w = Grid("...");
        var same = Router.FindPath(w, (1, 0), new[] { (1, 0) }, Free)!;
        Assert.Single(same.Cells);
        Assert.Equal(0, same.Cost);

        double Cost(int cx, int cy) => cx == 0 ? double.PositiveInfinity : 1.0;
        var fromBlocked = Router.FindPath(w, (0, 0), new[] { (2, 0) }, Cost);
        Assert.NotNull(fromBlocked);
    }

    [Fact]
    public void Doors_and_exits_are_walkable_but_windows_are_not()
    {
        var w = Grid(
            ".D.E",
            "####");

        Assert.NotNull(Router.FindPath(w, (0, 0), new[] { (3, 0) }, Free));

        var windows = Grid(".W.");
        Assert.Null(Router.FindPath(windows, (0, 0), new[] { (2, 0) }, Free));
    }
}
