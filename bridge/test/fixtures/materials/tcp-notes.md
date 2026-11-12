---
tags: [networks, tcp]
aliases: [TCP notes]
---
Notes from the transport lectures, written before the first heading.

# TCP congestion control
TCP keeps a congestion window (cwnd) on the sender.

## Slow start
The window doubles every round trip until it reaches ssthresh.

```bash
# this line is code, not a heading
ss -ti
```

### Fast recovery ###
After three duplicate ACKs, the sender halves cwnd and skips slow start.
