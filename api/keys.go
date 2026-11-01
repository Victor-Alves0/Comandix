package main

import (
	"crypto/sha256"
	"database/sql"
	"encoding/hex"
	"encoding/json"
	"errors"
	"net/http"
)

// Adiantamento e transferência levam o mesmo código de envio do lançamento: se a resposta se perder,
// repetir devolve o que já foi feito em vez de fazer de novo.

// actionPrint resume a ação e o conteúdo; o mesmo código com outro resumo é outro pedido.
func actionPrint(parts ...any) string {
	b, _ := json.Marshal(parts)
	sum := sha256.Sum256(b)
	return hex.EncodeToString(sum[:])
}

// validKey responde o erro quando o código veio malformado. Vazio vale: é a tela antiga ainda em cache.
func validKey(w http.ResponseWriter, key string) bool {
	if key != "" && !validLaunchKey.MatchString(key) {
		writeErr(w, http.StatusBadRequest, "código de envio inválido")
		return false
	}
	return true
}

// keyAnswered diz se o código já foi usado e, nesse caso, já respondeu. Com o mesmo conteúdo chama replay.
// Roda antes das outras validações: a repetição precisa funcionar mesmo com a comanda já fundida ou o caixa fechado.
func keyAnswered(w http.ResponseWriter, q queryer, key, print, changed string, replay func(ref int64)) bool {
	if key == "" {
		return false
	}
	var saved string
	var ref int64
	err := q.QueryRow(`SELECT fingerprint, ref FROM action_keys WHERE key = ?`, key).Scan(&saved, &ref)
	switch {
	case errors.Is(err, sql.ErrNoRows):
		return false
	case err != nil:
		serverErr(w, err)
	case saved != print:
		writeErr(w, http.StatusUnprocessableEntity, changed)
	default:
		replay(ref)
	}
	return true
}

// saveKey grava o código na mesma transação da ação: ou os dois ficam, ou nenhum.
func saveKey(tx *sql.Tx, key, print string, ref int64) error {
	if key == "" {
		return nil
	}
	_, err := tx.Exec(`INSERT INTO action_keys (key, fingerprint, ref) VALUES (?, ?, ?)`, key, print, ref)
	return err
}
