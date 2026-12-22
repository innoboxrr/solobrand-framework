---
'@solobrand/platform': patch
'@solobrand/generator': patch
'@solobrand/cli': patch
---

The CRM outbox keeps no personal data past its limit (72 hours by default): events SoloBrand refused, or that ran out of tries, lose their contact and data too, and so do those of an app not linked to the CRM yet. Linking an app later sends the events of the last 72 hours, not everything since it was made. `sb verify` warns, without failing, when an app sets no limit (`outboxMaxAgeDays: null`).
