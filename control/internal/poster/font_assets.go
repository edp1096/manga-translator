package poster

// FontAsset returns the embedded file used to typeset a selectable poster font.
func FontAsset(id string) string {
	for _, font := range posterFonts {
		if font.id == id {
			return "extension/fonts/" + font.file
		}
	}
	return ""
}
