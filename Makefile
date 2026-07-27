# Bucket — development entry points. No external services required.

.PHONY: dev test build clean

# Interactive dev console against ./dev-data (fixtures, no Telegram/API).
dev:
	npm run dev

test:
	npm test

build:
	npm run build

clean:
	rm -rf dist dev-data
