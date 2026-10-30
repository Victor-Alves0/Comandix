package main

import (
	"fmt"
	"slices"
	"time"
)

// Séries para o gráfico de linhas dos relatórios: quanto cada garçom, produto, forma de pagamento… fez em cada
// dia do período (ou em cada hora, quando o período é um dia só). Os 5 maiores vêm separados; o resto soma em "Outros".

type Series struct {
	Key    string  `json:"key"`
	Total  int64   `json:"total_cents"`
	Values []int64 `json:"values"` // um valor por item de Buckets
}

type SeriesSet struct {
	Hourly   bool     `json:"hourly"`
	Buckets  []string `json:"buckets"` // "2026-10-30" ou, por hora, "14"
	Waiter   []Series `json:"waiter"`
	Product  []Series `json:"product"`
	Category []Series `json:"category"`
	Payment  []Series `json:"payment"`
	Canceled []Series `json:"canceled"`
}

const seriesKeep = 5

type seriesPoint struct {
	bucket, key string
	cents       int64
}

func (s *Server) seriesPoints(query, from, to string) []seriesPoint {
	rows, err := s.db.Query(query, from, to)
	if err != nil {
		return nil
	}
	defer rows.Close()
	var out []seriesPoint
	for rows.Next() {
		var p seriesPoint
		rows.Scan(&p.bucket, &p.key, &p.cents)
		out = append(out, p)
	}
	return out
}

// seriesBuckets: do primeiro ao último horário com dado, sem buracos, para o eixo do tempo não mentir.
func seriesBuckets(hourly bool, all ...[]seriesPoint) []string {
	var found []string
	for _, points := range all {
		for _, p := range points {
			found = append(found, p.bucket)
		}
	}
	if len(found) == 0 {
		return []string{}
	}
	first, last := slices.Min(found), slices.Max(found)
	out := []string{}
	if hourly {
		var a, b int
		fmt.Sscan(first, &a)
		fmt.Sscan(last, &b)
		for h := a; h <= b; h++ {
			out = append(out, fmt.Sprintf("%02d", h))
		}
		return out
	}
	day, err := time.Parse("2006-01-02", first)
	if err != nil {
		return found
	}
	for key := first; key <= last; key = day.Format("2006-01-02") {
		out = append(out, key)
		day = day.AddDate(0, 0, 1)
	}
	return out
}

func shapeSeries(points []seriesPoint, buckets []string) []Series {
	index := map[string]int{}
	for i, b := range buckets {
		index[b] = i
	}
	byKey := map[string]*Series{}
	list := []*Series{}
	for _, p := range points {
		s := byKey[p.key]
		if s == nil {
			s = &Series{Key: p.key, Values: make([]int64, len(buckets))}
			byKey[p.key] = s
			list = append(list, s)
		}
		s.Values[index[p.bucket]] += p.cents
		s.Total += p.cents
	}
	slices.SortStableFunc(list, func(a, b *Series) int { return int(max(min(b.Total-a.Total, 1), -1)) })
	out := []Series{}
	for i, s := range list {
		if i < seriesKeep {
			out = append(out, *s)
			continue
		}
		if i == seriesKeep {
			out = append(out, Series{Key: fmt.Sprintf("Outros (%d)", len(list)-seriesKeep), Values: make([]int64, len(buckets))})
		}
		rest := &out[seriesKeep]
		rest.Total += s.Total
		for j, v := range s.Values {
			rest.Values[j] += v
		}
	}
	return out
}

func (s *Server) reportSeries(from, to string) SeriesSet {
	hourly := from == to
	bucket := func(col string) string {
		if hourly {
			return "strftime('%H', " + col + ", 'localtime')"
		}
		return "date(" + col + ", 'localtime')"
	}
	closed := bucket("t.closed_at")
	waiter := s.seriesPoints(closedTotals+`SELECT `+closed+`, e.name, SUM(t.total) FROM t JOIN employees e ON e.id = t.waiter_id GROUP BY 1, t.waiter_id`, from, to)
	payment := s.seriesPoints(closedTotals+`
		SELECT b, key, SUM(v) FROM (
			SELECT `+closed+` AS b, p.method_name AS key, p.amount_cents AS v FROM order_payments p JOIN t ON t.id = p.order_id WHERE p.canceled_at IS NULL
			UNION ALL
			SELECT `+closed+`, COALESCE(t.payment_method, 'outro'), t.total FROM t
			WHERE NOT EXISTS (SELECT 1 FROM order_payments p WHERE p.order_id = t.id AND p.canceled_at IS NULL)
		) GROUP BY 1, 2`, from, to)
	const sold = ` FROM order_items i JOIN orders o ON o.id = i.order_id JOIN products p ON p.id = i.product_id
		WHERE o.status = 'closed' AND i.quantity > i.canceled_qty AND o.closed_at >= datetime(?, 'utc') AND o.closed_at < datetime(?, '+1 day', 'utc') GROUP BY 1, 2`
	product := s.seriesPoints(`SELECT `+bucket("o.closed_at")+`, i.product_name, SUM((i.quantity - i.canceled_qty) * i.unit_price_cents)`+sold, from, to)
	category := s.seriesPoints(`SELECT `+bucket("o.closed_at")+`, COALESCE(NULLIF(p.category, ''), 'Sem categoria'), SUM((i.quantity - i.canceled_qty) * i.unit_price_cents)`+sold, from, to)
	canceled := s.seriesPoints(`SELECT `+bucket("canceled_at")+`, COALESCE(NULLIF(cancel_reason, ''), 'Sem motivo'), SUM(canceled_qty * unit_price_cents)
		FROM order_items WHERE canceled_qty > 0 AND canceled_at >= datetime(?, 'utc') AND canceled_at < datetime(?, '+1 day', 'utc') GROUP BY 1, 2`, from, to)

	buckets := seriesBuckets(hourly, waiter, payment, product, category, canceled)
	return SeriesSet{Hourly: hourly, Buckets: buckets, Waiter: shapeSeries(waiter, buckets), Product: shapeSeries(product, buckets),
		Category: shapeSeries(category, buckets), Payment: shapeSeries(payment, buckets), Canceled: shapeSeries(canceled, buckets)}
}
