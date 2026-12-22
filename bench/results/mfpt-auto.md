# MFPT bearing fault data, test rig

Settings: band auto, threshold default, 1 s segments. A finding counts for a recording when it appears in more than half of its segments.

| True fault | Recordings detected | Segments detected | Recordings with another finding |
|---|---|---|---|
| outer-race | 10/10 (100%) | 38/39 (97%) | 0/10 (0%) |
| inner-race | 7/7 (100%) | 21/21 (100%) | 0/7 (0%) |

Healthy recordings with a false alarm: 0/3 (0%); healthy segments with any finding: 0/18 (0%).

| Recording | True condition | Segments | Findings (segments) |
|---|---|---|---|
| baseline_1 | none | 6 | - |
| baseline_2 | none | 6 | - |
| baseline_3 | none | 6 | - |
| OuterRaceFault_1 | outer-race | 6 | outer-race 5 |
| OuterRaceFault_2 | outer-race | 6 | outer-race 6 |
| OuterRaceFault_3 | outer-race | 6 | outer-race 6 |
| OuterRaceFault_vload_1 | outer-race | 3 | outer-race 3 |
| OuterRaceFault_vload_2 | outer-race | 3 | outer-race 3 |
| OuterRaceFault_vload_3 | outer-race | 3 | outer-race 3 |
| OuterRaceFault_vload_4 | outer-race | 3 | outer-race 3 |
| OuterRaceFault_vload_5 | outer-race | 3 | outer-race 3 |
| OuterRaceFault_vload_6 | outer-race | 3 | outer-race 3 |
| OuterRaceFault_vload_7 | outer-race | 3 | outer-race 3 |
| InnerRaceFault_vload_1 | inner-race | 3 | inner-race 3, cage 1 |
| InnerRaceFault_vload_2 | inner-race | 3 | inner-race 3, outer-race 1 |
| InnerRaceFault_vload_3 | inner-race | 3 | inner-race 3 |
| InnerRaceFault_vload_4 | inner-race | 3 | inner-race 3 |
| InnerRaceFault_vload_5 | inner-race | 3 | inner-race 3 |
| InnerRaceFault_vload_6 | inner-race | 3 | inner-race 3 |
| InnerRaceFault_vload_7 | inner-race | 3 | inner-race 3 |
