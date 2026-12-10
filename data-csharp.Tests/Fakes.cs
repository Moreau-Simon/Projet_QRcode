using DataService;

namespace data_csharp.Tests;

/// <summary>Base PostgreSQL simulée en mémoire.</summary>
public sealed class FakeStore : IScanStore
{
    public Dictionary<string, ScanRecord> Rows { get; } = new();
    public bool Down { get; set; }
    public int FindCalls { get; private set; }

    public Task<ScanRecord> RecordScanAsync(string valeur, string symbologie, CancellationToken ct = default)
    {
        ThrowIfDown();
        var now = DateTime.UtcNow;
        Rows[valeur] = Rows.TryGetValue(valeur, out var existing)
            ? existing with { ScanCount = existing.ScanCount + 1, Symbologie = symbologie, LastScan = now }
            : new ScanRecord(valeur, symbologie, 1, now, now);
        return Task.FromResult(Rows[valeur]);
    }

    public Task<ScanRecord?> FindAsync(string valeur, CancellationToken ct = default)
    {
        ThrowIfDown();
        FindCalls++;
        return Task.FromResult(Rows.TryGetValue(valeur, out var r) ? r : null);
    }

    private void ThrowIfDown()
    {
        if (Down)
        {
            throw new StoreUnavailableException("Base de données indisponible");
        }
    }
}

/// <summary>Cache Redis simulé en mémoire.</summary>
public sealed class FakeCache : IScanCache
{
    public Dictionary<string, ScanRecord> Entries { get; } = new();
    public bool Down { get; set; }

    public Task<ScanRecord?> GetAsync(string valeur)
    {
        if (Down) throw new InvalidOperationException("Redis down");
        return Task.FromResult(Entries.TryGetValue(valeur, out var r) ? r : null);
    }

    public Task SetAsync(ScanRecord record)
    {
        if (Down) throw new InvalidOperationException("Redis down");
        Entries[record.Valeur] = record;
        return Task.CompletedTask;
    }
}
