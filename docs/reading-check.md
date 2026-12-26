# Reading check: gpt-6-luna, real calls

Produced by `npm run eval:reading -- --write`. Single messages in English, Hinglish, Hindi, Tamil and Tamil in Latin letters. Correct means everything the agent acts on is right (wish, day, slot, yes or no), and nothing was added.

| Set | Rules only | Rules + LLM |
|---|---|---|
| Unseen: written after the reader was finished, first run | 36 / 46 | **42 / 46** |
| The same set now, after its misses were looked at | 37 / 46 | 44 / 46 |
| Tuned: used while building it | 52 / 79 | 77 / 79 |

- LLM calls: 119 for 125 messages, failed: 0. Median 1.7 s, 95th percentile 3.5 s, ₹0.0169 per call.
- A wrong reading is not yet a wrong booking: everything except STOP is read back and written only after a yes.

## Wrong readings

Unseen:
- "who gave you my number and what is this about": expected {"question":"who"}, got {"question":"other"}
- "The box was crushed and the screen had a crack so I refused it": expected {"damaged":true}, got {"rto":"refused","damaged":true}

Tuned:
- "Will you people reduce the price a bit? Otherwise I am not interested": expected {"promise":true}, got {"rto":"refused","promise":true}
- "अरे, कल सुबह मेरी मीटिंग है—शाम को आ जाइए, मैं घर पर रहूँगी।": expected {"no":true,"slot":"evening"}, got {"yes":true}
