#include <iostream>
#include <fstream>
#include <sstream>
#include <vector>
#include <ctime>
#include "route.h"
using namespace std;

// ─────────────────────────────────────────────────────────────────────────────
//  SafeRoute C++ Engine — main.cpp
//
//  INPUT FILE FORMAT (data/input.txt):
//    Line 1: gridCols gridRows startCol startRow endCol endRow riskWeight
//    Line 2: WEATHER temp windSpeed visibility rainMm
//    Line 3+: dangerCol dangerRow severity confirmations type
//
//  OUTPUT FILE: data/output.txt
// ─────────────────────────────────────────────────────────────────────────────

void printBanner() {
    cout << "\n";
    cout << "  ╔══════════════════════════════════════════╗\n";
    cout << "  ║   SafeRoute — Conflict Zone AI Engine    ║\n";
    cout << "  ║   Modified A* | Risk + Weather Model     ║\n";
    cout << "  ╚══════════════════════════════════════════╝\n\n";
}

int main() {
    printBanner();

    ifstream in("data/input.txt");
    if (!in.is_open()) {
        cerr << "  [ERROR] Cannot open data/input.txt\n";
        cerr << "  Run from project root: .\\saferoute (Windows) or ./saferoute (Linux)\n";
        return 1;
    }

    // Line 1: grid and route params
    int gridCols, gridRows, startCol, startRow, endCol, endRow;
    float riskWeight;
    in >> gridCols >> gridRows >> startCol >> startRow >> endCol >> endRow >> riskWeight;

    cout << "  [INFO] Grid:     " << gridCols << "x" << gridRows << "\n";
    cout << "  [INFO] Start:    (" << startCol << ", " << startRow << ")\n";
    cout << "  [INFO] End:      (" << endCol   << ", " << endRow   << ")\n";
    cout << "  [INFO] RiskWt:   " << riskWeight << "\n\n";

    // Line 2: weather
    WeatherData weather;
    string weatherTag;
    in >> weatherTag >> weather.temp >> weather.windSpeed >> weather.visibility >> weather.rainMm;
    weather.condition  = "parsed";
    weather.riskFactor = 0; // computed inside

    cout << "  [WEATHER] Temp=" << weather.temp << "°C  Wind=" << weather.windSpeed
         << "m/s  Vis=" << weather.visibility << "km  Rain=" << weather.rainMm << "mm/h\n\n";

    // Remaining lines: danger reports
    vector<DangerReport> reports;
    int dc, dr, conf;
    float sev;
    string type;
    long long now = (long long)time(nullptr) * 1000LL;

    while (in >> dc >> dr >> sev >> conf >> type) {
        DangerReport r;
        r.col = dc; r.row = dr;
        r.severity = sev; r.confirmations = conf;
        r.type = type;
        r.timestamp = now - (rand() % 1800000); // random age 0-30min
        reports.push_back(r);
    }
    in.close();

    cout << "  [INFO] Loaded " << reports.size() << " danger report(s)\n";
    cout << "  [INFO] Running modified A*...\n\n";

    // Run pathfinder
    PathResult result = findSafestPath(
        gridCols, gridRows,
        startCol, startRow,
        endCol,   endRow,
        reports, weather, riskWeight
    );

    // Write output
    ofstream out("data/output.txt");
    if (!out.is_open()) { cerr << "  [ERROR] Cannot write output.txt\n"; return 1; }

    if (!result.success) {
        out << "STATUS: FAILED\n";
        out << "MESSAGE: " << result.message << "\n";
        cerr << "  [FAILED] " << result.message << "\n";
        return 1;
    }

    out << "STATUS: SUCCESS\n";
    out << "MESSAGE: " << result.message << "\n";
    out << "STEPS: "    << result.path.size()          << "\n";
    out << "DISTANCE: " << result.totalDistance        << "\n";
    out << "RISK: "     << result.totalRisk            << "\n";
    out << "FUEL: "     << result.fuelEstimate         << "\n";
    out << "SUSTAIN: "  << result.sustainScore         << "\n";
    out << "WEATHER_RISK: " << computeWeatherRisk(weather) << "\n";
    out << "---\n";
    for (auto& p : result.path) out << p.first << " " << p.second << "\n";
    out.close();

    // Print summary
    cout << "  ╔══════════════════════════════════╗\n";
    cout << "  ║          ROUTE RESULT            ║\n";
    cout << "  ╠══════════════════════════════════╣\n";
    cout << "  ║  Status:      SUCCESS            ║\n";
    cout << "  ║  Steps:       " << result.path.size()        << "\n";
    cout << "  ║  Distance:    " << result.totalDistance      << " km\n";
    cout << "  ║  Risk Score:  " << result.totalRisk          << "\n";
    cout << "  ║  Fuel Est:    " << result.fuelEstimate       << " units\n";
    cout << "  ║  Sustain:     " << result.sustainScore       << "%\n";
    cout << "  ╚══════════════════════════════════╝\n\n";
    cout << "  [INFO] Output written to data/output.txt\n";
    cout << "  [INFO] Open index.html in browser to visualize.\n\n";

    return 0;
}