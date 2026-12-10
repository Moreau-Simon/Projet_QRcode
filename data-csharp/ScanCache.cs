using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using StackExchange.Redis;

namespace DataService;

/// <summary>
/// Cache des suivis de scans (clé / valeur / durée de vie).
///
/// Stratégie :
///  - lecture  : cache-aside (on lit le cache, sinon PostgreSQL puis on remplit le cache) ;
///  - écriture : write-through (après chaque scan enregistré, l'entrée est réécrite avec
///               le nouveau compteur, elle n'est donc jamais périmée) ;
///  - invalidation : réécriture à chaque scan + expiration automatique (TTL, 1 h par défaut).
/// Le cache est facultatif : s'il est indisponible, le service continue avec PostgreSQL.
/// </summary>
public interface IScanCache
{
    Task<ScanRecord?> GetAsync(string valeur);
    Task SetAsync(ScanRecord record);
}

public static class CacheKeys
{
    /// <summary>
    /// Clé Redis d'une valeur : "scan:" + SHA-256 de la valeur.
    /// Le hachage donne une clé de taille fixe quelle que soit la longueur d'un QR code
    /// et évite les caractères spéciaux (URL, espaces, ...).
    /// </summary>
    public static string ForValue(string valeur)
    {
        var hash = SHA256.HashData(Encoding.UTF8.GetBytes(valeur));
        return "scan:" + Convert.ToHexString(hash).ToLowerInvariant();
    }
}

public sealed class RedisScanCache(IConnectionMultiplexer redis, TimeSpan ttl, ILogger<RedisScanCache> logger) : IScanCache
{
    public async Task<ScanRecord?> GetAsync(string valeur)
    {
        var cached = await redis.GetDatabase().StringGetAsync(CacheKeys.ForValue(valeur));
        if (cached.IsNullOrEmpty)
        {
            return null;
        }

        var record = JsonSerializer.Deserialize<ScanRecord>(cached.ToString());
        // Protection contre une collision (improbable) ou une entrée corrompue
        if (record is null || record.Valeur != valeur)
        {
            logger.LogWarning("Entrée de cache incohérente ignorée");
            return null;
        }
        return record;
    }

    public async Task SetAsync(ScanRecord record)
    {
        var json = JsonSerializer.Serialize(record);
        await redis.GetDatabase().StringSetAsync(CacheKeys.ForValue(record.Valeur), json, ttl);
    }
}
