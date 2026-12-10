namespace DataService;

/// <summary>Logique du Data Access : validation, persistance et utilisation du cache.</summary>
public sealed class ScanService(IScanStore store, IScanCache cache, ILogger<ScanService> logger)
{
    public const int MaxValueLength = 4096;
    public const int MaxSymbologyLength = 32;
    public const string UnknownSymbology = "INCONNUE";

    /// <summary>FP4 : conserve le suivi d'un scan réussi et renvoie le compteur à jour.</summary>
    public async Task<ScanRecord> RecordAsync(ScanRequest? request, CancellationToken ct = default)
    {
        var valeur = ValidateValue(request?.Valeur);
        var symbologie = NormalizeSymbology(request?.Symbologie);

        var record = await store.RecordScanAsync(valeur, symbologie, ct);

        // Write-through : le cache reflète immédiatement le nouveau compteur
        await TryCacheAsync(() => cache.SetAsync(record));
        return record;
    }

    /// <summary>FP6 : consulte le compteur et la date du dernier scan d'une valeur.</summary>
    /// <returns>Null si la valeur n'a jamais été scannée.</returns>
    public async Task<LookupResult?> FindAsync(string? valeur, CancellationToken ct = default)
    {
        var cle = ValidateValue(valeur);

        ScanRecord? cached = null;
        await TryCacheAsync(async () => cached = await cache.GetAsync(cle));
        if (cached is not null)
        {
            return new LookupResult(cached, ScanSource.Cache);
        }

        var record = await store.FindAsync(cle, ct);
        if (record is null)
        {
            return null;
        }

        await TryCacheAsync(() => cache.SetAsync(record));
        return new LookupResult(record, ScanSource.Postgres);
    }

    public static string ValidateValue(string? valeur)
    {
        if (string.IsNullOrWhiteSpace(valeur))
        {
            throw new ScanValidationException("La valeur est obligatoire.");
        }
        if (valeur.Length > MaxValueLength)
        {
            throw new ScanValidationException($"La valeur dépasse {MaxValueLength} caractères.");
        }
        return valeur;
    }

    public static string NormalizeSymbology(string? symbologie)
    {
        if (string.IsNullOrWhiteSpace(symbologie))
        {
            return UnknownSymbology;
        }
        var s = symbologie.Trim().ToUpperInvariant();
        return s.Length > MaxSymbologyLength ? s[..MaxSymbologyLength] : s;
    }

    private async Task TryCacheAsync(Func<Task> action)
    {
        try
        {
            await action();
        }
        catch (Exception ex)
        {
            // Le cache n'est qu'une optimisation : une panne Redis ne bloque pas le service
            logger.LogWarning(ex, "Cache Redis indisponible, poursuite avec PostgreSQL");
        }
    }
}
