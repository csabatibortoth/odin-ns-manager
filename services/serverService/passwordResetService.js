// Lost passwords: a user asks for a link, it is mailed to the address of their
// account, and the link lets them choose a new password once, within 30 minutes (AES-23).
// - The token is 32 random bytes; only its SHA-256 is stored, in MongoDB (collection
//   passwordresets), so a restart or a second server does not lose the links.
// - Using a link deletes it in the same step (findOneAndDelete): a link works once, also
//   when it is sent twice at the same moment.
// - A link belongs to the sign-in version of its account (tokenVersion): a password change,
//   "sign out everywhere" or a restore of the account makes every older link invalid.
// - The answer of a request is the same for every address; the token is never logged
//   (it travels in the body of the requests, not in their address, which a proxy in front of the server logs).
const crypto = require('crypto');
const path = require('path');
const config = require('../../config/config');
const mailService = require('./mailService');

const LIFETIME_MINUTES = 30;
const LIFETIME = LIFETIME_MINUTES * 60 * 1000;
const MAX_PENDING = 1000; // links waiting in all, so a flood of requests can not fill the database
const COOLDOWN = 60 * 1000; // between two mails to the same account

const hash = (token) => crypto.createHash('sha256').update(token).digest('hex');
const logs = () => require('../apiService/apiService').logService;
const error = (status, message, details) => Object.assign(new Error(message), { status, details });
const invalidLink = () => error(400, 'The link is not valid any more. Ask for a new one.');
const tokenShape = (token) => typeof token === 'string' && /^[A-Za-z0-9_-]{43}$/.test(token);

// The mongoose of freya-ns-api: the connection is opened by it
let model;
function Reset() {
    if (model) return model;
    const freya = path.dirname(require.resolve('freya-ns-api/package.json'));
    const mongoose = require(require.resolve('mongoose', { paths: [freya] }));
    if (mongoose.models.PasswordReset) return (model = mongoose.models.PasswordReset);
    const schema = new mongoose.Schema({
        hash: { type: String, required: true, unique: true },
        user: { type: mongoose.Schema.Types.ObjectId, required: true, index: true },
        tokenVersion: { type: Number, required: true },
        createdAt: { type: Date, required: true },
        // MongoDB removes a link when it has expired (a TTL index; it runs about once a minute, so the expiry is also checked)
        expiresAt: { type: Date, required: true, index: { expires: 0 } },
    }, { collection: 'passwordresets', versionKey: false });
    model = mongoose.model('PasswordReset', schema);
    return model;
}

function isAvailable() {
    return mailService.isConfigured() && Boolean(config.publicUrl);
}

// Mails the link, when the address belongs to an active account. Nothing tells
// whether it did: the answer is the same for every address.
async function request(email) {
    if (!isAvailable()) throw error(404, 'Lost password mails are not set up');
    if (typeof email !== 'string' || !/^[^\s@]+@[^\s@]+$/.test(email.trim())) throw error(400, 'Validation failed', { email: 'email is not valid' });

    const User = require('freya-ns-api/model/mongoDB/userModel');
    const user = await User.findOne({ email: email.trim().toLowerCase(), active: true });
    if (!user) return null;
    const now = Date.now();
    // the account is returned for the audit trail only (never shown to the client): also when no mail goes out
    if (await Reset().exists({ user: user._id, createdAt: { $gt: new Date(now - COOLDOWN) } })) return user;
    if (await Reset().countDocuments({ expiresAt: { $gt: new Date(now) } }) >= MAX_PENDING) return user;

    const token = crypto.randomBytes(32).toString('base64url');
    await Reset().create({ hash: hash(token), user: user._id, tokenVersion: user.tokenVersion ?? 0, createdAt: new Date(now), expiresAt: new Date(now + LIFETIME) });

    const link = `${config.publicUrl.replace(/\/$/, '')}/#/reset/${token}`;
    try {
        await mailService.send({
            to: user.email,
            subject: 'Choose a new password',
            text: `Hello ${user.displayName || user.username},\n\nSomebody asked for a new password of your account (${user.username}). Open this link within ${LIFETIME_MINUTES} minutes to choose one:\n\n${link}\n\nIf it was not you, ignore this mail: nothing is changed.`,
        });
        logs().addSecurityLogInfoEntry('Lost password mail sent for ', user.username);
    } catch (err) {
        logs().addErrorLogErrorEntry('Lost password mail could not be sent: ', err.message);
    }
    return user;
}

// The account of a link that is still good, or null
async function accountOf(entry) {
    if (!entry || entry.expiresAt.getTime() <= Date.now()) return null;
    const User = require('freya-ns-api/model/mongoDB/userModel');
    const user = await User.findOne({ _id: entry.user, active: true }).select('username tokenVersion').lean();
    return user && (user.tokenVersion ?? 0) === entry.tokenVersion ? user : null;
}

// Is the link still good?
async function check(token) {
    if (!tokenShape(token)) return false;
    return Boolean(await accountOf(await Reset().findOne({ hash: hash(token) }).lean()));
}

async function reset(token, password) {
    if (!tokenShape(token)) throw invalidLink();
    // a wrong password does not use up the link
    if (typeof password !== 'string' || password.length < 8 || password.length > 128) {
        throw error(400, 'Validation failed', { password: 'password must be 8 to 128 characters' });
    }
    // taken and deleted in one step: of two requests with the same link, only one gets it
    const entry = await Reset().findOneAndDelete({ hash: hash(token) }).lean();
    const user = await accountOf(entry);
    if (!user) throw invalidLink();

    // Compare and set (AES-23 review): the password changes only while the account still has the sign-in version
    // the link was made for, and the same write moves that version on. Of two DIFFERENT links of one account used at
    // the same moment, only the first write matches; the second finds a newer version and is refused, so it can
    // not overwrite the password that was just chosen. (An account of before tokenVersion has none: that is 0.)
    const { hashPassword } = require('freya-ns-api/services/authService/authService');
    const passwordHash = await hashPassword(password);
    const User = require('freya-ns-api/model/mongoDB/userModel');
    const version = entry.tokenVersion === 0 ? { $in: [0, null] } : entry.tokenVersion;
    const { modifiedCount } = await User.updateOne(
        { _id: entry.user, active: true, tokenVersion: version },
        { $set: { passwordHash }, $inc: { tokenVersion: 1 } } // signs the user out everywhere, and ends the other links
    );
    if (!modifiedCount) throw invalidLink();
    await Reset().deleteMany({ user: entry.user });
    logs().addSecurityLogInfoEntry('Password reset by mail: ', user.username);
    return user; // for the audit trail
}

module.exports = { isAvailable, request, check, reset, LIFETIME_MINUTES };
