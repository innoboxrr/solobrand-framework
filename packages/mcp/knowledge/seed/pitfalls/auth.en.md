---
title: Auth and policies
tags: [auth, policies, security, csrf]
---
# Pitfalls: auth and policies

- **Answering 403 for someone else's row.** It leaks that the row exists. Owner-scoped policies answer 404.
- **Opening an action "for now".** Anything not granted is denied; add it to `policy.public` only if anyone may really call it.
- **Trusting `user_id` from the request body.** The owner column is set from the session, never from input.
- **Turning off CSRF for a cookie route.** Cookie sessions need CSRF; API tokens do not use cookies.
- **Logging tokens, passwords or reset links.**
