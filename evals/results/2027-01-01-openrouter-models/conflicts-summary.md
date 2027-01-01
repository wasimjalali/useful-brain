# conflicts, 2027-01-01

Each cell: cohere/embed-5-fast / baai/bge-m3. The bar compares each floor with baai/bge-m3 at 0.5.

| Floor | Tuning: known pairs kept | Tuning: pairs to read | Brightwell: known pairs kept | Brightwell: pairs to read | Bar |
| --- | --- | --- | --- | --- | --- |
| 0.20 | 24 / 24 of 24 | 683 / 693 | 7 / 8 of 8 | 3013 (1600 read) / 3040 (1600 read) | missed: 1 lost in Brightwell |
| 0.25 | 24 / 24 of 24 | 683 / 693 | 7 / 8 of 8 | 3013 (1600 read) / 3040 (1600 read) | missed: 1 lost in Brightwell |
| 0.30 | 24 / 24 of 24 | 683 / 693 | 7 / 8 of 8 | 3011 (1600 read) / 3040 (1600 read) | missed: 1 lost in Brightwell |
| 0.35 | 24 / 24 of 24 | 683 / 693 | 7 / 8 of 8 | 2989 (1600 read) / 3040 (1600 read) | missed: 1 lost in Brightwell |
| 0.40 | 24 / 24 of 24 | 666 / 693 | 7 / 8 of 8 | 2926 (1600 read) / 3040 (1600 read) | missed: 1 lost in Brightwell |
| 0.45 | 24 / 24 of 24 | 582 / 693 | 7 / 8 of 8 | 2738 (1600 read) / 3040 (1600 read) | missed: 1 lost in Brightwell |
| 0.50 | 24 / 24 of 24 | 385 / 692 | 7 / 8 of 8 | 2348 (1600 read) / 3040 (1600 read) | missed: 1 lost in Brightwell |
| 0.55 | 24 / 24 of 24 | 167 / 674 | 7 / 8 of 8 | 1749 (1600 read) / 3036 (1600 read) | missed: 1 lost in Brightwell |
| 0.60 | 23 / 24 of 24 | 83 / 585 | 7 / 8 of 8 | 1111 / 2995 (1600 read) | missed: 1 lost in Tuning, 1 lost in Brightwell |
| 0.65 | 18 / 24 of 24 | 48 / 346 | 4 / 8 of 8 | 645 / 2701 (1600 read) | missed: 6 lost in Tuning, 4 lost in Brightwell |
| 0.70 | 14 / 20 of 24 | 32 / 87 | 3 / 8 of 8 | 327 / 1836 (1600 read) | missed: 10 lost in Tuning, 5 lost in Brightwell |

No floor meets the bar.

| Known pair | Reading | cohere/embed-5-fast: similarity | Neighbour | baai/bge-m3: similarity | Neighbour |
| --- | --- | --- | --- | --- | --- |
| ct001 | labelled | 0.810 | 1 | 0.891 | 1 |
| ct002 | labelled | 0.776 | 1 | 0.831 | 1 |
| ct003 | labelled | 0.633 | 1 | 0.789 | 1 |
| ct004 | labelled | 0.766 | 1 | 0.825 | 1 |
| ct005 | labelled | 0.733 | 1 | 0.762 | 1 |
| ct006 | labelled | 0.816 | 1 | 0.879 | 1 |
| ct007 | labelled | 0.722 | 1 | 0.795 | 1 |
| ct008 | labelled | 0.727 | 1 | 0.818 | 1 |
| ct009 | labelled | 0.794 | 1 | 0.804 | 1 |
| ct010 | labelled | 0.751 | 1 | 0.835 | 1 |
| ct011 | labelled | 0.766 | 1 | 0.838 | 1 |
| ct012 | labelled | 0.675 | 1 | 0.716 | 1 |
| ct013 | labelled | 0.732 | 1 | 0.745 | 1 |
| ct014 | labelled | 0.849 | 1 | 0.837 | 1 |
| ct015 | labelled | 0.629 | 1 | 0.711 | 1 |
| ct016 | labelled | 0.627 | 1 | 0.657 | 1 |
| ct017 | labelled | 0.755 | 1 | 0.754 | 1 |
| ct018 | labelled | 0.551 | 1 | 0.666 | 1 |
| ct019 | labelled | 0.617 | 1 | 0.658 | 1 |
| ct020 | labelled | 0.697 | 1 | 0.768 | 1 |
| ct021 | labelled | 0.647 | 1 | 0.673 | 1 |
| ct022 | labelled | 0.659 | 1 | 0.768 | 1 |
| ct023 | labelled | 0.684 | 1 | 0.726 | 1 |
| ct024 | labelled | 0.728 | 1 | 0.830 | 1 |
| Brightwell 1 | real | 0.846 | 1 | 0.861 | 1 |
| Brightwell 2 | real | 0.817 | 1 | 0.829 | 1 |
| Brightwell 3 | real | 0.610 | 2 | 0.780 | 1 |
| Brightwell 4 | debatable | 0.778 | 1 | 0.797 | 1 |
| Brightwell 5 | debatable | 0.634 | 6 | 0.807 | 2 |
| Brightwell 6 | debatable | 0.618 | 2 | 0.795 | 2 |
| Brightwell 7 | real | 0.695 | 1 | 0.750 | 2 |
| Brightwell 8 | real | 0.609 | 2 | 0.748 | 2 |

Spent by this step: $0.0131, counted from the replies, at most $0.15.
By the key's own count: $0.0000 by this step, $0.4729 in all, of $5.00 for all tests.
