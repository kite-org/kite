package utils

import "strings"

// FuzzyMatch reports whether every rune in query appears in order in target.
// Matching is case-insensitive and requires no contiguous substring.
func FuzzyMatch(target, query string) bool {
	query = strings.ToLower(query)
	if query == "" {
		return true
	}
	queryRunes := []rune(query)
	queryIndex := 0
	for _, r := range strings.ToLower(target) {
		if r == queryRunes[queryIndex] {
			queryIndex++
			if queryIndex == len(queryRunes) {
				return true
			}
		}
	}
	return false
}
