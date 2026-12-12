---
'@solobrand/cli': patch
---

P24-212: `sb build --preview`, the Studio's preview build — `data-sb-src="<path>:<line>:<column>"` on every native element of the app's own JSX and an Alt+click runtime that posts `solobrand:studio:reveal` to the parent frame (origin of document.referrer only). A build without the flag has neither (tested).
