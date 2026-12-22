---
category: database
---

# Geolocation (Haversine + Bounding Box)

Store lat/lng points and search by proximity using a two-pass approach: a bounding-box SQL pre-filter, then an exact Haversine distance calculation in the application layer.

## Schema

```sql
CREATE TABLE places (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  name       TEXT NOT NULL,
  latitude   REAL NOT NULL,
  longitude  REAL NOT NULL,
  category   TEXT NOT NULL DEFAULT 'general',
  created_at TEXT NOT NULL
);
```

## Endpoints

| Method | Path             | Auth     |
| ------ | ---------------- | -------- |
| `POST` | `/places`        | Required |
| `GET`  | `/places`        | Optional |
| `GET`  | `/places/nearby` | Optional |
| `GET`  | `/places/bbox`   | Optional |
| `GET`  | `/places/:id`    | Optional |

Register `/places/nearby` and `/places/bbox` **before** `/places/:id` — otherwise the literal segments are captured as the `id` parameter.

## Haversine distance

SQLite has trigonometric functions only in builds with its math functions enabled, so compute distance in TypeScript after a bounding-box SQL pre-filter:

```ts
const EARTH_RADIUS_KM = 6371.0;

function haversineKm(lat1: number, lng1: number, lat2: number, lng2: number): number {
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) ** 2;
  return EARTH_RADIUS_KM * 2 * Math.asin(Math.sqrt(a));
}

function toRad(deg: number): number {
  return (deg * Math.PI) / 180;
}
```

## Bounding box

Approximate the search area as a rectangle before the expensive Haversine pass:

```ts
function boundingBox(lat: number, lng: number, radiusKm: number) {
  const deltaLat = radiusKm / 111.0;
  const deltaLng = radiusKm / (111.0 * Math.max(Math.cos(toRad(lat)), 0.001));
  return {
    minLat: lat - deltaLat,
    maxLat: lat + deltaLat,
    minLng: lng - deltaLng,
    maxLng: lng + deltaLng,
  };
}
```

## Two-pass nearby search

```ts
async findNearby(lat: number, lng: number, radiusKm: number): Promise<PlaceWithDistance[]> {
  const box = boundingBox(lat, lng, radiusKm);

  // Pass 1: rough SQL bounding-box filter (fast, uses BETWEEN index if available)
  const candidates = await executor.fetchAll(
    `SELECT * FROM places
     WHERE latitude BETWEEN ? AND ? AND longitude BETWEEN ? AND ?`,
    [box.minLat, box.maxLat, box.minLng, box.maxLng],
  );

  // Pass 2: exact Haversine filter + sort
  const results = candidates
    .map((row) => {
      const distKm = haversineKm(lat, lng, Number(row['latitude']), Number(row['longitude']));
      return { ...row, distanceKm: Math.round(distKm * 10000) / 10000 };
    })
    .filter((r) => r.distanceKm <= radiusKm)
    .sort((a, b) => a.distanceKm - b.distanceKm);

  return results;
}
```

## Input validation

```ts
import { ValidationError, ValidationException } from '@hideyukimori/nene2-framework';

const MAX_RADIUS_KM = 20_000;
const DEFAULT_RADIUS_KM = 10;

// Number(null) and Number('') are 0, so check presence before converting.
function parseNumberParam(params: URLSearchParams, name: string): number | undefined {
  const raw = params.get(name);
  if (raw === null || raw.trim() === '') {
    return undefined;
  }
  const value = Number(raw);
  return Number.isFinite(value) ? value : undefined;
}

function validateNearbyParams(params: URLSearchParams) {
  const lat = parseNumberParam(params, 'lat');
  const lng = parseNumberParam(params, 'lng');
  const radiusParam = params.get('radius');
  const radius = radiusParam === null ? DEFAULT_RADIUS_KM : parseNumberParam(params, 'radius');

  const errors: ValidationError[] = [];
  if (lat === undefined || lat < -90 || lat > 90) {
    errors.push(
      new ValidationError('lat', 'lat is required and must be -90 to 90', 'out_of_range'),
    );
  }
  if (lng === undefined || lng < -180 || lng > 180) {
    errors.push(
      new ValidationError('lng', 'lng is required and must be -180 to 180', 'out_of_range'),
    );
  }
  if (radius === undefined) {
    errors.push(new ValidationError('radius', 'radius must be a number', 'invalid_number'));
  }
  if (lat === undefined || lng === undefined || radius === undefined || errors.length > 0) {
    throw new ValidationException(errors);
  }
  return { lat, lng, radiusKm: Math.min(Math.max(radius, 0), MAX_RADIUS_KM) };
}
```

A missing or empty `lat`/`lng` must be rejected explicitly: `Number(null)` is `0`, so a naive `Number(params.get('lat'))` silently searches around (0, 0).

Clamp `radius` to `[0, 20000]` rather than rejecting out-of-range values — an overly large radius is not invalid, just expensive.

## Security checklist

| Check                         | Pattern                                            |
| ----------------------------- | -------------------------------------------------- |
| Coordinate injection          | Validate range: lat ∈ [-90, 90], lng ∈ [-180, 180] |
| Radius DoS                    | Clamp to `MAX_RADIUS_KM`                           |
| SQL injection via coordinates | Parameterized queries only                         |

## Framework features used

| Feature        | Import                                   |
| -------------- | ---------------------------------------- |
| Validation     | `ValidationException`, `ValidationError` |
| UTC timestamps | `utcNowIso`                              |
