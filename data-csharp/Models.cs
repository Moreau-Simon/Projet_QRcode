using System.Text.Json.Serialization;

namespace DataService;

/// <summary>Demande d'enregistrement d'un scan réussi (envoyée par l'Ambassadeur).</summary>
public class ScanRequest
{
    /// <summary>Valeur décodée et déjà normalisée par le Data Process.</summary>
    [JsonPropertyName("valeur")]
    public string Valeur { get; set; } = string.Empty;

    /// <summary>Symbologie reconnue (QR, EAN-13, CODE-39, ...). Facultative.</summary>
    [JsonPropertyName("symbologie")]
    public string? Symbologie { get; set; }
}

/// <summary>Suivi d'une valeur scannée (une ligne de la table scans).</summary>
public sealed record ScanRecord(
    [property: JsonPropertyName("valeur")] string Valeur,
    [property: JsonPropertyName("symbologie")] string Symbologie,
    [property: JsonPropertyName("scan_count")] int ScanCount,
    [property: JsonPropertyName("first_scan")] DateTime FirstScan,
    [property: JsonPropertyName("last_scan")] DateTime LastScan);

/// <summary>Origine de la donnée renvoyée : le cache Redis ou la base PostgreSQL.</summary>
public enum ScanSource
{
    Cache,
    Postgres
}

public sealed record LookupResult(ScanRecord Record, ScanSource Source);

/// <summary>Paramètre d'entrée invalide (renvoyé en HTTP 400).</summary>
public sealed class ScanValidationException(string message) : Exception(message);

/// <summary>La base de données ne répond pas (renvoyé en HTTP 503).</summary>
public sealed class StoreUnavailableException(string message, Exception? inner = null) : Exception(message, inner);
