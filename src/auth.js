const jwt = require('jsonwebtoken');
const config = require('./config');

const sign = (u) => jwt.sign({ id: u.id, role: u.role, name: u.name }, config.jwtSecret, { expiresIn: '7d' });

function requireAuth(role) {
  return (req, res, next) => {
    try {
      const token = (req.headers.authorization || '').replace(/^Bearer /i, '');
      req.user = jwt.verify(token, config.jwtSecret, { algorithms: ['HS256'] });
    } catch {
      return res.status(401).json({ error: 'Login required' });
    }
    if (role && req.user.role !== role) return res.status(403).json({ error: 'Admins only' });
    next();
  };
}

module.exports = { sign, requireAuth };
