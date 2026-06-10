#include "route.h"
#include <cmath>
#include <queue>
#include <algorithm>
#include <climits>
using namespace std;

// ── HEURISTIC ─────────────────────────────────────────────────────────────────
float heuristic(int c1, int r1, int c2, int r2) {
    return sqrt(pow((float)(c1-c2), 2) + pow((float)(r1-r2), 2));
}

// ── WEATHER RISK ──────────────────────────────────────────────────────────────
// Turns weather conditions into a routing cost penalty
float computeWeatherRisk(const WeatherData& w) {
    float risk = 0;
    if (w.rainMm > 5)          risk += 3.0f;
    else if (w.rainMm > 1)     risk += 1.5f;
    if (w.windSpeed > 15)      risk += 2.0f;
    else if (w.windSpeed > 8)  risk += 1.0f;
    if (w.visibility < 2)      risk += 3.0f;
    else if (w.visibility < 5) risk += 1.5f;
    return min(risk, 8.0f);
}

// ── CELL RISK ─────────────────────────────────────────────────────────────────
// Modified risk model:
//   - Each report spreads risk within radius 4
//   - Time decay: 50% every 30 minutes
//   - Proximity weighting: closer = stronger
float computeCellRisk(int col, int row, vector<DangerReport>& reports) {
    float totalRisk = 0, totalWeight = 0;
    long long now = (long long)time(nullptr) * 1000LL; // ms

    for (auto& r : reports) {
        float dist = heuristic(col, row, r.col, r.row);
        if (dist > 4.0f) continue;

        // Time decay: e^(-0.693 * age_minutes / 30)
        long long ageMs  = now - r.timestamp;
        float ageMins    = ageMs / 60000.0f;
        float ageFactor  = exp(-0.693f * ageMins / 30.0f);

        float proxFactor = 1.0f / (1.0f + dist);
        float confFactor = 1.0f + 0.15f * min(r.confirmations, 5);

        float weight     = ageFactor * proxFactor * confFactor;
        totalRisk   += r.severity * weight;
        totalWeight += weight;
    }
    if (totalWeight == 0) return 0;
    return min(totalRisk / totalWeight, 10.0f);
}

// ── SUSTAINABILITY SCORE ──────────────────────────────────────────────────────
float computeSustainability(const PathResult& r, const WeatherData& w) {
    float maxDist  = 25.0f;
    float maxRisk  = 200.0f;
    float dScore   = max(0.0f, 1.0f - r.totalDistance / maxDist);
    float rScore   = max(0.0f, 1.0f - r.totalRisk     / maxRisk);
    float wRisk    = computeWeatherRisk(w);
    float wScore   = max(0.0f, 1.0f - wRisk / 8.0f);
    return (dScore * 0.35f + rScore * 0.45f + wScore * 0.2f) * 100.0f;
}

// ── MODIFIED A* ───────────────────────────────────────────────────────────────
// f(n) = g(n) + h(n) + riskWeight * risk(n) + weatherFactor * 0.15
PathResult findSafestPath(
    int gridCols, int gridRows,
    int startCol, int startRow,
    int endCol,   int endRow,
    vector<DangerReport>& reports,
    WeatherData& weather,
    float riskWeight
) {
    PathResult result;
    result.success = false;

    // Bounds check
    if (startCol < 0 || startCol >= gridCols || startRow < 0 || startRow >= gridRows ||
        endCol   < 0 || endCol   >= gridCols || endRow   < 0 || endRow   >= gridRows) {
        result.message = "ERROR: Coordinates out of bounds";
        return result;
    }

    float weatherFactor = computeWeatherRisk(weather);

    // Cost + parent grids
    vector<vector<float>> gCost(gridCols, vector<float>(gridRows, 1e9f));
    vector<vector<pair<int,int>>> parent(gridCols, vector<pair<int,int>>(gridRows, {-1,-1}));
    vector<vector<bool>> closed(gridCols, vector<bool>(gridRows, false));

    gCost[startCol][startRow] = 0;

    // Min-heap
    priority_queue<Node, vector<Node>, greater<Node>> openSet;
    Node sn;
    sn.col = startCol; sn.row = startRow;
    sn.g = 0; sn.h = heuristic(startCol, startRow, endCol, endRow);
    sn.risk = computeCellRisk(startCol, startRow, reports);
    sn.f = sn.h + riskWeight * sn.risk + weatherFactor * 0.15f;
    openSet.push(sn);

    // 8-directional movement
    int dc[] = {-1,-1,-1, 0, 0, 1, 1, 1};
    int dr[] = {-1, 0, 1,-1, 1,-1, 0, 1};

    bool found = false;
    int  iter  = 0;
    const int MAX_ITER = 5000;

    while (!openSet.empty() && iter++ < MAX_ITER) {
        Node curr = openSet.top(); openSet.pop();
        int cc = curr.col, cr = curr.row;
        if (closed[cc][cr]) continue;
        closed[cc][cr] = true;
        if (cc == endCol && cr == endRow) { found = true; break; }

        for (int d = 0; d < 8; d++) {
            int nc = cc + dc[d];
            int nr = cr + dr[d];
            if (nc < 0 || nc >= gridCols || nr < 0 || nr >= gridRows) continue;
            if (closed[nc][nr]) continue;

            float moveCost = (dc[d] != 0 && dr[d] != 0) ? 1.414f : 1.0f;
            float cellRisk = computeCellRisk(nc, nr, reports);
            float newG     = gCost[cc][cr] + moveCost;
            float newF     = newG
                           + heuristic(nc, nr, endCol, endRow)
                           + riskWeight * cellRisk
                           + weatherFactor * 0.15f;

            if (newG < gCost[nc][nr]) {
                gCost[nc][nr]  = newG;
                parent[nc][nr] = {cc, cr};
                Node nn;
                nn.col = nc; nn.row = nr;
                nn.g = newG; nn.risk = cellRisk;
                nn.h = heuristic(nc, nr, endCol, endRow);
                nn.f = newF;
                openSet.push(nn);
            }
        }
    }

    if (!found) { result.message = "ERROR: No path found"; return result; }

    // Reconstruct
    int cc = endCol, cr = endRow;
    while (cc != -1 && cr != -1) {
        result.path.push_back({cc, cr});
        auto [pc, pr] = parent[cc][cr];
        cc = pc; cr = pr;
    }
    reverse(result.path.begin(), result.path.end());

    // Stats
    for (int i = 1; i < (int)result.path.size(); i++) {
        auto [x1,y1] = result.path[i-1];
        auto [x2,y2] = result.path[i];
        result.totalDistance += heuristic(x1,y1,x2,y2) * 0.005f * 111.0f; // km
        result.totalRisk     += computeCellRisk(x2, y2, reports);
    }
    result.fuelEstimate = result.totalDistance * 0.08f + result.totalRisk * 0.05f;
    result.sustainScore = computeSustainability(result, weather);
    result.success      = true;
    result.message      = "OK";
    return result;
}