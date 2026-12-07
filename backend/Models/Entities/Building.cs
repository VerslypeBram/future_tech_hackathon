namespace FireDrone.Backend.Models.Entities;

/// <summary>One floor loaded from the grid JSON.</summary>
public class Building
{
    public string Name { get; set; } = "";
    public int Width { get; set; }
    public int Height { get; set; }
    public double CellSize { get; set; } = 0.5;
    public List<string> Grid { get; set; } = new();
    public List<Room> Rooms { get; set; } = new();
}
