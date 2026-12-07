import axios from 'axios';

export const api = axios.create({
  baseURL: '/api',
  withCredentials: true,
  headers: {
    'Content-Type': 'application/json',
  },
});

api.interceptors.response.use(
  (response) => {
    // Return the response data body directly if wrapped by backend TransformInterceptor
    if (response.data && 'data' in response.data) {
      return response.data.data;
    }
    return response.data;
  },
  (error) => {
    const rawMsg = error.response?.data?.message;
    const message =
      (Array.isArray(rawMsg) ? rawMsg[0] : rawMsg) ||
      error.message ||
      'Đã xảy ra lỗi, vui lòng thử lại sau.';
    const err = new Error(message) as Error & { status?: number };
    err.status = error.response?.status;
    return Promise.reject(err);
  },
);

