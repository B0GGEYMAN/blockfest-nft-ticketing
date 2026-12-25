OZ_TAG        := v5.1.0
FORGE_STD_TAG := v1.9.7

.PHONY: install build test clean

install:
	mkdir -p lib
	test -d lib/openzeppelin-contracts || forge install OpenZeppelin/openzeppelin-contracts@$(OZ_TAG) --no-git
	test -d lib/forge-std || forge install foundry-rs/forge-std@$(FORGE_STD_TAG) --no-git

build: install
	forge build --sizes

test: install
	forge test -vvv

clean:
	forge clean
