using Ignis.Backend.DTOs;

namespace Ignis.Backend.Interfaces;

public interface ICommandService
{
    /// <summary>Apply a command to the world state. Returns an optional alert to broadcast.</summary>
    AlertDto? Handle(CommandDto command);
}
