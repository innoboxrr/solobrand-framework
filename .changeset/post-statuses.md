---
"@solobrand/platform": patch
---

socialService reads every post state SoloBrand returns (published, publishing, partially_published, cancelled), not only draft/scheduled/failed: a post sent now came back as a bad answer although it went out.
