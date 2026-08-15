def add(x, y):
    return x + y

def subtract(x, y):
    return x - y

def multiply(x, y):
    return x * y

def divide(x, y):
    if y == 0:
        return "Error: Cannot divide by zero!"
    return x / y

def main():
    print("--- Hardcoded AI Calculator Tests ---")
    print(f"5 + 3 = {add(5, 3)}")
    print(f"10 - 4 = {subtract(10, 4)}")
    print(f"7 * 6 = {multiply(7, 6)}")
    print(f"20 / 5 = {divide(20, 5)}")
    print(f"10 / 0 = {divide(10, 0)}")
    print("-------------------------------------")

if __name__ == "__main__":
    main()
