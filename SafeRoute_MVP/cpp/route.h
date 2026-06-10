#ifndef ROUTE_H
#define ROUTE_H

#include <vector>
#include <string>
using namespace std;

// ── DATA STRUCTURES ───────────────────────────────────────────────────────────

struct Node {
    int col, row;          // Grid position
    float g, h, f, risk;  // A* costs
    int parentCol, parentRow;
    bool operator>(const Node& o) const { return f > o.f; }
};

struct DangerReport {
    int col, row;
    float severity;        // 0.0 – 10.0
    long long timestamp;   // Unix ms
    int confirmations;
    string type;           // shelling, fire, blocked, conflict
};

struct WeatherData {
    float temp;
    float windSpeed;       // m/s
    float visibility;      // km
    float rainMm;          // mm/h
    float riskFactor;      // computed: 0–8
    string condition;
};

struct PathResult {
    vector<pair<int,int>> path;
    float totalDistance;
    float totalRisk;
    float fuelEstimate;
    float sustainScore;
    bool  success;
    string message;
};

// ── FUNCTION DECLARATIONS ─────────────────────────────────────────────────────

// Core A* with weather factor
// Formula: f(n) = g(n) + h(n) + riskWeight*risk(n) + weatherFactor
PathResult findSafestPath(
    int gridCols, int gridRows,
    int startCol, int startRow,
    int endCol,   int endRow,
    vector<DangerReport>& reports,
    WeatherData& weather,
    float riskWeight = 2.5f
);

// Risk at a grid cell (with time decay + proximity)
float computeCellRisk(int col, int row, vector<DangerReport>& reports);

// Weather risk factor
float computeWeatherRisk(const WeatherData& w);

// Euclidean heuristic
float heuristic(int c1, int r1, int c2, int r2);

// Sustainability score (0–100)
float computeSustainability(const PathResult& r, const WeatherData& w);

#endif