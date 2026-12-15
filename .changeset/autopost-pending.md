---
'@solobrand/platform': patch
---

P24-262 Autopost: `socialService` now waits for a slow call. SoloBrand holds a service call about 8 s and then answers `{ status: 'pending', operation_id }`; a post that adapts several photos takes longer, and `post()` read that pending answer as `platform.bad_response` although the post was made. Every `socialService` method now waits for the operation (`services.wait`, up to 20 s) and returns its result; still running after that, the error is `platform.pending` with its `operation_id`. `services.wait()` also keeps a failed operation's `detail` code (`no_social_accounts`…) in `params.detail`, as a direct call already did.
