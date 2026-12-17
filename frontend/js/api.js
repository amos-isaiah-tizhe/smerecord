const API_BASE_URL = 'http://localhost:5000/api';

class API {
  static getToken() {
    return localStorage.getItem('token');
  }

  static setToken(token) {
    localStorage.setItem('token', token);
  }

  static clearToken() {
    localStorage.removeItem('token');
  }

  static getHeaders() {
    const headers = {
      'Content-Type': 'application/json'
    };
    const token = this.getToken();
    if (token) {
      headers['Authorization'] = `Bearer ${token}`;
    }
    return headers;
  }

  static async request(endpoint, method = 'GET', body = null) {
    const options = {
      method,
      headers: this.getHeaders()
    };

    if (body) {
      options.body = JSON.stringify(body);
    }

    try {
      const response = await fetch(`${API_BASE_URL}${endpoint}`, options);
      const data = await response.json();

      if (!response.ok) {
        throw new Error(data.message || 'Request failed');
      }

      return data;
    } catch (error) {
      throw error;
    }
  }

  // Auth endpoints
  static async register(name, email, password) {
    return this.request('/auth/register', 'POST', { name, email, password });
  }

  static async login(email, password) {
    return this.request('/auth/login', 'POST', { email, password });
  }

  // Books endpoints
  static async getBooks() {
    return this.request('/books', 'GET');
  }

  static async createBook(name, description) {
    return this.request('/books', 'POST', { name, description });
  }

  // Transactions endpoints
  static async getTransactions() {
    return this.request('/transactions', 'GET');
  }

  static async createTransaction(amount, description, type, category, book, date) {
    return this.request('/transactions', 'POST', { amount, description, type, category, book, date });
  }

  // Categories endpoints
  static async getCategories() {
    return this.request('/categories', 'GET');
  }

  static async createCategory(name, type) {
    return this.request('/categories', 'POST', { name, type });
  }

  // Notifications endpoints
  static async getNotifications() {
    return this.request('/notifications', 'GET');
  }

  static async markNotificationAsRead(id) {
    return this.request(`/notifications/${id}/read`, 'PUT');
  }

  // Admin endpoints
  static async getUsers() {
    return this.request('/admin/users', 'GET');
  }

  static async deleteUser(id) {
    return this.request(`/admin/users/${id}`, 'DELETE');
  }

  static async sendNotification(message, type, recipientId) {
    return this.request('/admin/notifications', 'POST', { message, type, recipientId });
  }

  static async getAllTransactions() {
    return this.request('/admin/transactions', 'GET');
  }
}
