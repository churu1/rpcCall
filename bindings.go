//go:build bindings

package main

import (
	"github.com/wailsapp/wails/v2"
	"github.com/wailsapp/wails/v2/pkg/options"
)

// Wails runs a separate executable to inspect method signatures. Building the
// application must never open or migrate the developer's live database.
func main() {
	if err := wails.Run(&options.App{Bind: []interface{}{&App{}}}); err != nil {
		panic(err)
	}
}
