// Console output library

function clearConsole() {
  document.getElementById("console").textContent = "";
}

// User message functionality - shows in UI console but not browser console
function userMessage(message) {
  const consoleDiv = document.getElementById("console");
  const timestamp = new Date().toLocaleTimeString();
  const line = `${timestamp} ${message}\n`;
  // append adds a text node instead of re-serializing the whole console each message
  consoleDiv.append(line);
  consoleDiv.scrollTop = consoleDiv.scrollHeight;
}

// Bug reports go to both the user (simple message) and the developer (technical message)
function userMessageAboutBug(userMsg, consoleMsg) {
  userMessage(`BUG: ${userMsg}`);
  console.error(`BUG: ${consoleMsg}`);
}

// Override only console.log to catch unapproved usage
const originalConsoleLog = console.log;

console.log = function (...args) {
  const message = args
    .map((arg) => (typeof arg === "object" ? JSON.stringify(arg) : String(arg)))
    .join(" ");
  userMessageAboutBug("using unapproved console.log", message);
  originalConsoleLog(...args);
};

// Approved console logging function for internal use
// This is specifically for console.log - console.error is not overridden and can be used directly
function consoleLogApproved(...args) {
  originalConsoleLog(...args);
}
