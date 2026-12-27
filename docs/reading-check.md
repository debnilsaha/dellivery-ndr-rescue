# Reading check: gpt-6-luna, real calls

Produced by `npm run eval:reading -- --write`. Single messages in English, Hinglish, Hindi, Tamil and Tamil in Latin letters. Correct means everything the agent acts on is right (wish, day, slot, yes or no), and nothing was added.

| Set | Rules only | Rules + LLM |
|---|---|---|
| Unseen: written after the reader was finished, first run | 36 / 46 | **42 / 46** |
| The same set now, after its misses were looked at | 38 / 46 | 45 / 46 |
| Tuned: used while building it | 58 / 79 | 77 / 79 |

- LLM calls: 192 for 236 messages, failed: 0. Median 1.8 s, 95th percentile 2.8 s, ₹0.0185 per call.
- A wrong reading is not yet a wrong booking: everything except STOP is read back and written only after a yes.

## Is it a yes?

The riskiest decision: after "Is this correct?" a wrong yes writes to the TMS, a missed yes only asks again. "Ok wait", "let me ask my wife" or "ok, but who are you?" must not count.

| Set | Rules only | Rules + LLM |
|---|---|---|
| Unseen: written after the rules were finished, first run | 43 / 46 (0 wrong yes, 3 asked again) | **45 / 46 (0 wrong yes, 1 asked again)** |
| The same set now, after its misses were looked at | 46 / 46 (0 wrong yes, 0 asked again) | 46 / 46 (0 wrong yes, 0 asked again) |
| Tuned: used while building it | 65 / 65 (0 wrong yes, 0 asked again) | 65 / 65 (0 wrong yes, 0 asked again) |

Wrong yes: none. Asked again: none.

## Wrong readings

Unseen:
- "The box was crushed and the screen had a crack so I refused it": expected {"damaged":true}, got {"rto":"refused","damaged":true}

Tuned:
- "The seal was broken and one shoe was missing so I gave it back to the delivery boy": expected {"damaged":true}, got {"rto":"refused","damaged":true}
- "अरे, कल सुबह मेरी मीटिंग है—शाम को आ जाइए, मैं घर पर रहूँगी।": expected {"no":true,"slot":"evening"}, got {"yes":true}
