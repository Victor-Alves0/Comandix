package main

import (
	"embed"
	"io/fs"
	"net/http"
	"path"
	"strings"
)

// O build do frontend (web/) é gerado em api/static e embutido no binário:
// o restaurante roda um programa só, sem Node e sem internet.
//
//go:embed all:static
var staticFS embed.FS

func spaHandler() http.Handler {
	root, _ := fs.Sub(staticFS, "static")
	files := http.FileServerFS(root)
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if strings.HasPrefix(r.URL.Path, "/api/") {
			writeErr(w, http.StatusNotFound, "rota não encontrada")
			return
		}
		name := strings.TrimPrefix(path.Clean(r.URL.Path), "/")
		if _, err := fs.Stat(root, name); name == "" || err != nil {
			// Rotas do React (/mesa/12, /equipe…) recebem o index.html.
			index, err := fs.ReadFile(root, "index.html")
			if err != nil {
				http.Error(w, "frontend não compilado: rode `npm run build` em web/", http.StatusNotFound)
				return
			}
			w.Header().Set("Cache-Control", "no-cache")
			w.Header().Set("Content-Type", "text/html; charset=utf-8")
			w.Write(index)
			return
		}
		if strings.HasPrefix(name, "assets/") {
			// Arquivos do Vite têm hash no nome, então podem ficar em cache para sempre.
			w.Header().Set("Cache-Control", "public, max-age=31536000, immutable")
		}
		files.ServeHTTP(w, r)
	})
}
