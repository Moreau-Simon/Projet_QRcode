using Npgsql;

namespace DataService;

/// <summary>Persistance du suivi des scans. Seul point d'accès à PostgreSQL.</summary>
public interface IScanStore
{
    /// <summary>FS_4.1 + FS_4.2 : crée le suivi (compteur = 1) ou l'incrémente, et date le scan.</summary>
    Task<ScanRecord> RecordScanAsync(string valeur, string symbologie, CancellationToken ct = default);

    /// <summary>FS_6.1 : lit le compteur et la date d'une valeur. Null si la valeur n'a jamais été scannée.</summary>
    Task<ScanRecord?> FindAsync(string valeur, CancellationToken ct = default);
}

public sealed class PostgresScanStore(NpgsqlDataSource dataSource, ILogger<PostgresScanStore> logger) : IScanStore
{
    private const string Columns = "valeur, symbologie, scan_count, first_scan, last_scan";

    public async Task<ScanRecord> RecordScanAsync(string valeur, string symbologie, CancellationToken ct = default)
    {
        // Upsert atomique : pas de course entre "rechercher" et "enregistrer"
        const string sql = $@"
            INSERT INTO scans (valeur, symbologie) VALUES (@valeur, @symbologie)
            ON CONFLICT (valeur) DO UPDATE SET
                scan_count = scans.scan_count + 1,
                symbologie = EXCLUDED.symbologie,
                last_scan  = CURRENT_TIMESTAMP
            RETURNING {Columns};";

        return await ExecuteAsync(async () =>
        {
            await using var cmd = dataSource.CreateCommand(sql);
            cmd.Parameters.AddWithValue("valeur", valeur);
            cmd.Parameters.AddWithValue("symbologie", symbologie);
            await using var reader = await cmd.ExecuteReaderAsync(ct);
            await reader.ReadAsync(ct);
            return Map(reader);
        });
    }

    public async Task<ScanRecord?> FindAsync(string valeur, CancellationToken ct = default)
    {
        const string sql = $"SELECT {Columns} FROM scans WHERE valeur = @valeur";

        return await ExecuteAsync<ScanRecord?>(async () =>
        {
            await using var cmd = dataSource.CreateCommand(sql);
            cmd.Parameters.AddWithValue("valeur", valeur);
            await using var reader = await cmd.ExecuteReaderAsync(ct);
            return await reader.ReadAsync(ct) ? Map(reader) : null;
        });
    }

    private static ScanRecord Map(NpgsqlDataReader r) => new(
        r.GetString(0),
        r.GetString(1),
        r.GetInt32(2),
        DateTime.SpecifyKind(r.GetDateTime(3), DateTimeKind.Utc),
        DateTime.SpecifyKind(r.GetDateTime(4), DateTimeKind.Utc));

    private async Task<T> ExecuteAsync<T>(Func<Task<T>> action)
    {
        try
        {
            return await action();
        }
        catch (Exception ex) when (ex is NpgsqlException or TimeoutException or System.Net.Sockets.SocketException)
        {
            logger.LogError(ex, "PostgreSQL indisponible");
            throw new StoreUnavailableException("Base de données indisponible", ex);
        }
    }
}
