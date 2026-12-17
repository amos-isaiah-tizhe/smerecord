class App {
  static init() {
    if (Utils.isLoggedIn()) {
      Dashboard.renderDashboard();
    } else {
      Auth.renderAuthPage();
    }
  }
}

// Initialize the app when DOM is ready
document.addEventListener('DOMContentLoaded', () => {
  App.init();
});
