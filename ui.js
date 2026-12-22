// Menu functionality
function toggleMenu() {
  const dropdown = document.getElementById("menuDropdown");
  dropdown.style.display =
    dropdown.style.display === "block" ? "none" : "block";
}

function closeMenu() {
  document.getElementById("menuDropdown").style.display = "none";
}

function expandAssemblyTextarea() {
  if (window.sinclaude) {
    // Directly call the expansion method to avoid event conflicts
    window.sinclaude.expandElement("assemblyEditor");
  }
}

function showAbout() {
  let aboutText =
    "Sinclaude\n\nA vanilla HTML/CSS/JavaScript Sinclair ZX81/Z80 emulator that runs entirely in the browser, co-written with Claude Opus 4.1 on launch date; updated with Fable 5.1 about a year later.";

  if (typeof BUILD_VERSION_BY_YAML !== "undefined") {
    aboutText += `\n\nCommit: ${BUILD_VERSION_BY_YAML().shortCommit || "Unknown"}`;
  }

  alert(aboutText);
  // Close menu after showing about
  closeMenu();
}

function updateRetroFontsToggle() {
  const retroFontsToggleEl = document.getElementById("retroFontsToggle");
  retroFontsToggleEl.textContent =
    (window.sinclaude.useSinclairFont ? "✓ " : "  ") + "Retro Fonts";
}

function toggleRetroFontsFromMenu() {
  window.sinclaude.setUseSinclairFont(!window.sinclaude.useSinclairFont);
  updateRetroFontsToggle();
  closeMenu();
}

// DOM-dependent setup waits for DOM ready
document.addEventListener("DOMContentLoaded", function () {
  const headerMenu = document.querySelector(".header-items");
  const dropdown = document.getElementById("menuDropdown");
  // Close the menu on a press outside it; nothing to do while it is closed
  document.addEventListener("pointerdown", function (event) {
    if (dropdown.style.display === "block" && !headerMenu.contains(event.target)) {
      closeMenu();
    }
  });
});
