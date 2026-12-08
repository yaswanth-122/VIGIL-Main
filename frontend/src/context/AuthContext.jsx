import React, { createContext, useContext, useState, useEffect } from 'react';
import { api } from '../services/api';

const AuthContext = createContext();

export function AuthProvider({ children }) {
  const [user, setUser] = useState(null);
  const [token, setToken] = useState(() => {
    localStorage.removeItem('vigil_auth_token');
    return sessionStorage.getItem('vigil_session_token');
  });
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    fetchCurrentUser();
  }, [token]);

  const fetchCurrentUser = async () => {
    const storedToken = sessionStorage.getItem('vigil_session_token');
    if (!storedToken) {
      setUser(null);
      setLoading(false);
      return;
    }

    try {
      setLoading(true);
      const res = await api.getUserProfile();
      if (res.success && res.user) {
        setUser(res.user);
      } else {
        sessionStorage.removeItem('vigil_session_token');
        setUser(null);
      }
    } catch (err) {
      console.error('Error fetching current user profile:', err);
      setUser(null);
    } finally {
      setLoading(false);
    }
  };

  const login = async (usernameOrEmail, password) => {
    const res = await api.login({ usernameOrEmail, password });
    if (res.success && res.user) {
      sessionStorage.setItem('vigil_session_token', res.token);
      setUser(res.user);
      setToken(res.token);
    }
    return res;
  };

  const register = async (userData) => {
    const res = await api.register(userData);
    return res;
  };

  const logout = () => {
    setUser(null);
    setToken(null);
    sessionStorage.removeItem('vigil_session_token');
    localStorage.removeItem('vigil_auth_token');
  };

  return (
    <AuthContext.Provider value={{ user, setUser, token, loading, login, register, logout }}>
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth() {
  return useContext(AuthContext);
}
