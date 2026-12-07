namespace FireDrone.Backend.Models.Entities;

public class Person
{
    public string Id { get; set; } = "";
    public double X { get; set; }
    public double Y { get; set; }
    public bool Detected { get; set; }
    public bool Evacuated { get; set; }
}
