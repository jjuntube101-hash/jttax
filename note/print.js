const printButton = document.querySelector('button.print');
if (printButton instanceof HTMLButtonElement) {
  printButton.hidden = false;
  printButton.addEventListener('click', () => window.print());
}
