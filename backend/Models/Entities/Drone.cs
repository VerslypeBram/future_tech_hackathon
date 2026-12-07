namespace FireDrone.Backend.Models.Entities;

public class Drone
{
    public string Id { get; set; } = "";
    public double X { get; set; }
    public double Y { get; set; }
    public double Z { get; set; }
    public double Battery { get; set; } = 1.0;
    public string State { get; set; } = "docked";
}
